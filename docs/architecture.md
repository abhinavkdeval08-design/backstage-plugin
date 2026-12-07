# Architecture and API reference

## Data flow

Adapters only write. The browser only reads. Both profiles and Fulfillments
are custom resources stored in each cluster; Backstage has no store of its own.

```
Adapter ──kubectl / Kubernetes API──▶ Fulfillment objects (in the cluster)

Browser ──▶ frontend plugin ──▶ Kubernetes plugin proxy (once per configured cluster)
                                  │
                                  ├─ GET /apis/runtimeconditions.io/v1alpha1/runtimeconditionsprofiles
                                  │        │
                                  │        ▼
                                  │  profiles matched to the current entity (workload.uri == source-location)
                                  │        │
                                  │        ▼
                                  │  one card per profile and cluster
                                  │
                                  └─ GET /apis/runtimeconditions.io/v1alpha1/fulfillments
                                         ?fieldSelector=spec.profileName=<profile>   (once per card)
                                           │
                                           ▼
                                  conditions table joined with Fulfillments by condition name
```

## How the pieces work

### Profile fetch

- File: `src/profiles.ts`, function `fetchAllProfiles`
- Calls `kubernetesApi.getClusters()` to list configured clusters.
- Per cluster, calls `kubernetesApi.proxy()` with path `/apis/runtimeconditions.io/v1alpha1/runtimeconditionsprofiles` (the `PROFILES_PATH` constant).
- Non-OK responses are skipped, so clusters without the CRD installed simply contribute nothing.
- Returns one `ProfileDeployment` per profile: `{ cluster, profile }`.

### Correlation

- File: `src/profiles.ts`, functions `entitySourceLocationUrl` and `deploymentsForEntity`
- The Component's `backstage.io/source-location` annotation is parsed with `parseLocationRef`, which strips the `url:` prefix. The result is compared to `profile.workload.uri`.
- Entities without the annotation match nothing. The tab is hidden for them via `isRuntimeConditionsAvailable`.
- Matching is by identity (repo URL), not by Kubernetes labels.

### Fulfillment fetch

- File: `src/fulfillments.ts`, function `fetchFulfillments`
- Per profile card, calls `kubernetesApi.proxy()` on the cluster the profile was found in, with path `/apis/runtimeconditions.io/v1alpha1/fulfillments?fieldSelector=spec.profileName=<name>` (see `fulfillmentsPath`). This lists Fulfillments in all namespaces; the API server filters them by profile name.
- `refersTo` keeps a Fulfillment only when its `spec.profileNamespace`, or its own namespace when that is not set, equals the profile's namespace. A profile of the same name in another namespace gets none of its Fulfillments.
- A non-OK response returns no Fulfillments and a `problem` message: the CRD is not installed (404), access is denied (401/403), or another status.
- Fulfillments are owned by the cluster: they survive Backstage restarts and any tool can read them. See [Fulfillments](./fulfillments.md) for the contract adapters follow.

### Rendering

- File: `src/components/RuntimeConditionsContent.tsx`
- Extension links: URLs matching `https://runtimeconditions.io/extensions/<ns>/<name>/runtimeconditions.extension.yaml` are rewritten to `https://github.com/runtimeconditions/extensions/blob/main/catalog/rc/<ns>/<ns>-<name>.yaml`. Other URLs are shown as-is.
- Kubernetes deep links: resources with `provider: "kubernetes"` and a `componentRef` render the reference as a link to `/catalog/<namespace>/<kind>/<name>/kubernetes`.
- Conditions table columns: Name, Kind, Interface, Optional, "Fulfilled in". The count is the number of distinct `spec.environment` values among the Fulfillments for the condition; `none` when zero, `unknown` when the Fulfillments could not be read. Conditions without a name cannot be reported, so they always show `none`.
- Expanding a condition row shows a table of every resource in those Fulfillments: Environment, Kind, Provider, Reference (linked as above), Automation.
- When the Fulfillments could not be read, the card shows why under the table.

## Frontend exports (`src/index.ts`)

- `runtimeConditionsPlugin`: the plugin object created with `createPlugin`. Id: `runtime-conditions`. It registers one route, `entityContent`, which is the mount point for the entity tab.
- `EntityRuntimeConditionsContent`: the routable extension rendered inside the tab. Fetches profiles and Fulfillments via the Kubernetes API, correlates them to the current entity, and renders one card per matching profile and cluster.
- `isRuntimeConditionsAvailable(entity)`: route guard for `EntityLayout.Route`. Returns true when the entity has a `backstage.io/source-location` annotation.
- The profile and Fulfillment types and helpers in `src/profiles.ts` and `src/fulfillments.ts`, and the form helpers in `src/form`.
