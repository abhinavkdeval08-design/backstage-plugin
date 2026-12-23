# Architecture and API reference

## Data flow

Adapters only write. The browser only reads. Both profiles and fulfillments
are custom resources stored in each cluster; Backstage has no store of its own.

```
Adapter ──kubectl / Kubernetes API──▶ RuntimeConditionsFulfillment objects (in the cluster)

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
                                  └─ GET /apis/runtimeconditions.io/v1alpha1/runtimeconditionsfulfillments
                                         ?fieldSelector=spec.profileName=<profile>   (once per card)
                                           │
                                           ▼
                                  conditions table joined with fulfillments by condition name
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
- Per profile card, calls `kubernetesApi.proxy()` on the cluster the profile was found in, with path `/apis/runtimeconditions.io/v1alpha1/runtimeconditionsfulfillments?fieldSelector=spec.profileName=<name>` (see `fulfillmentsPath`). This lists `RuntimeConditionsFulfillment` objects in all namespaces; the API server filters them by profile name.
- `refersTo` keeps a fulfillment only when its `spec.profileNamespace`, or its own namespace when that is not set, equals the profile's namespace. A profile of the same name in another namespace gets none of its fulfillments.
- A non-OK response returns no fulfillments and a `problem` message: the CRD is not installed (404), access is denied (401/403), or another status.
- Fulfillments are owned by the cluster: they survive Backstage restarts and any tool can read them. What a `RuntimeConditionsFulfillment` contains, and the rules adapters follow, are in the [CRD repo README](https://github.com/runtimeconditions/runtime-conditions-crd#readme).

### Rendering

- File: `src/components/RuntimeConditionsContent.tsx`
- Extension links: URLs matching `https://runtimeconditions.io/extensions/<ns>/<name>/runtimeconditions.extension.yaml` are rewritten to `https://github.com/runtimeconditions/extensions/blob/main/catalog/rc/<ns>/<ns>-<name>.yaml`. Other URLs are shown as-is.
- Kubernetes deep links: resources with `provider: "kubernetes"` and a `componentRef` render the reference as a link to `/catalog/<namespace>/<kind>/<name>/kubernetes`.
- Conditions table columns: Name, Kind, Interface, Optional, "Fulfilled in". The count is the number of distinct `spec.environment` values among the fulfillments for the condition; `none` when zero, `unknown` when the fulfillments could not be read. Conditions without a name cannot be reported, so they always show `none`.
- Expanding a condition row shows a table of every resource in those fulfillments: Environment, Kind, Provider, Reference (linked as above), Automation.
- When the fulfillments could not be read, the card shows why under the table.

### Extension catalog loader

- Files: `src/loader/`. Like `src/form`, it does not depend on Backstage or React.
- An admin lists catalogs in `app-config.yaml`; `readCatalogUrls` reads them and fails at startup on a URL that cannot work:

  ```yaml
  runtimeConditions:
    catalogs:
      - url: https://github.com/runtimeconditions/extensions/tree/main/catalog
  ```

- `ExtensionCatalog.fromUrl(url)` lists the releases in a GitHub directory with one call to the Git trees API (unauthenticated requests are limited by GitHub to 60 an hour per address). It recognises `<namespace>/<name>/releases/<version>/runtimeconditions.extension.yaml` and the older `<namespace>/<name>/<name>-<version>.yaml`, and ignores everything else.
- `load(entry)` downloads and validates one definition. `loadById(id)` takes it from the catalog when the catalog has that release, and otherwise downloads the ID itself (the HTTPS lookup the release contract describes). It throws when the file found carries a different `metadata.id`.
- `resolve(entryOrId)` loads an extension with its transitive `spec.dependencies` and returns `{ extension, registry }`, which go straight into `extractConditionForms(extension, registry)`.
- The browser calls `api.github.com` and `raw.githubusercontent.com` directly, so the Backstage `connect-src` content security policy has to allow both.

### Profile form

- Files: `src/components/ProfileForm.tsx` and `ProfileFormFields.tsx`. The tab shows **Create profile** when `runtimeConditions.catalogs` lists a catalog and the Component has a source location.
- Extensions and their versions come from the catalog loader. The newest version is selected first.
- `extractConditionForms` describes the fields. Free-form objects and recursive schemas are typed in as YAML.
- One profile can hold several conditions, from several extensions. `src/form/draft.ts` rejects two versions of one extension, and two extensions that define the same interface type for a kind.
- On **Generate YAML**, `buildProfile` checks the values, then `validateAgainstExtensions` checks the profile against the extension schemas. YAML is shown only when both pass.
- `workload.uri` is the Component's source location, so the profile correlates to the Component once it is in a cluster.
- The form does not save profiles and does not load existing ones. The user downloads the YAML.

## Frontend exports (`src/index.ts`)

- `runtimeConditionsPlugin`: the plugin object created with `createPlugin`. Id: `runtime-conditions`. It registers one route, `entityContent`, which is the mount point for the entity tab.
- `EntityRuntimeConditionsContent`: the routable extension rendered inside the tab. Fetches profiles and fulfillments via the Kubernetes API, correlates them to the current entity, and renders one card per matching profile and cluster.
- `isRuntimeConditionsAvailable(entity)`: route guard for `EntityLayout.Route`. Returns true when the entity has a `backstage.io/source-location` annotation.
- The profile and fulfillment types and helpers in `src/profiles.ts` and `src/fulfillments.ts`, the form helpers in `src/form`, and the catalog loader in `src/loader`.
