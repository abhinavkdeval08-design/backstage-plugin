# backstage-plugin

A [Backstage](https://backstage.io/) plugin for Runtime Conditions Profiles.

A `RuntimeConditionsProfile` is a portable, machine-readable list of what one workload needs at runtime. This plugin adds a **Runtime Conditions** tab to a Component's page. The tab shows one card per cluster where a matching profile is found, with the profile's workload, extensions, declared conditions, and which resources fulfilled each condition, as reported by platform adapters. Fulfillment is never inferred by this plugin. Only an adapter reports it.

## The mental model

| Concept | What it is | Where it lives |
| --- | --- | --- |
| **Profile** (`RuntimeConditionsProfile`) | A description of one codebase, independent of where it runs: its `workload.uri`, the `extensions` it uses, and the `conditions` it declares. Each condition has a `kind`, an `interface.type`, and an optional `optional` flag. | A custom resource (`runtimeconditions.io/v1alpha1`) in a cluster. Conceptually it could live anywhere; only the current fetch is Kubernetes. |
| **Deployment** | One cluster where a matching profile exists. The same profile in dev, prod, and federal means three deployments, shown as three cards on the Component page. | Derived: profile found in cluster X. |
| **Condition** | A capability the workload needs (e.g. `available-stock-capability`) with an interface contract. | `profile.conditions[]`. |
| **Fulfillment** | A report from a platform adapter that a condition is satisfied in an environment, and by which concrete resources. Never inferred by the plugin. Only reported. | A `Fulfillment` custom resource (`runtimeconditions.io/v1alpha1`) that the adapter creates in the same cluster as the profile. The plugin only reads it. |
| **Extension** | A pluggable capability the workload consumes. Extension URLs of the form `https://runtimeconditions.io/extensions/<ns>/<name>/runtimeconditions.extension.yaml` are linked by the UI to their definition in the `runtimeconditions/extensions` repo. | `profile.extensions[]`. |

**Correlation rule (important):** a profile belongs to a Component when the profile's `workload.uri` equals the Component's `backstage.io/source-location` annotation, with the `url:` prefix stripped. Matching is by identity (repo URL), not by Kubernetes labels.

Profile YAML doesn't have to live in Kubernetes at all. It can just as well live in a Git repo or a file server. This plugin only reads it from Kubernetes today because that's the only source wired up so far. The correlation and rendering logic doesn't assume Kubernetes. Only the current fetch does.

## Quickstart

Prerequisites:

- The Kubernetes plugin configured in your Backstage app with at least one cluster registered.
- The Runtime Conditions CRDs installed in each cluster you want scanned (chart 0.2.0 or later, Kubernetes 1.33 or later):

  ```
  helm install runtime-conditions-crd oci://ghcr.io/runtimeconditions/charts/runtime-conditions-crd
  ```

  `helm upgrade` from an older chart does not add the `Fulfillment` CRD; see [Fulfillments](docs/fulfillments.md) for the command that does.

- The identity Backstage uses for each cluster may `get` and `list` `runtimeconditionsprofiles` and `fulfillments` in the `runtimeconditions.io` group in all namespaces, through a ClusterRoleBinding. The chart's `runtimeconditions-fulfillment-viewer-role` ClusterRole covers Fulfillments; see [Fulfillments](docs/fulfillments.md#permissions).

Profiles and Fulfillments are listed from every configured cluster through the Kubernetes plugin's proxy API. No per-entity Kubernetes annotation, `kubernetes.customResources` config, or backend plugin is needed.

Install:

```
yarn --cwd packages/app add @runtimeconditions/backstage-plugin
```

Then in `packages/app/src/components/catalog/EntityPage.tsx`:

```tsx
import {
  EntityRuntimeConditionsContent,
  isRuntimeConditionsAvailable,
} from '@runtimeconditions/backstage-plugin';

<EntityLayout.Route
  path="/runtime-conditions"
  title="Runtime Conditions"
  if={isRuntimeConditionsAvailable}
>
  <EntityRuntimeConditionsContent />
</EntityLayout.Route>
```

Open any Component with a `backstage.io/source-location` annotation. A "Runtime Conditions" tab appears.

## Documentation

- [Usage: critical-path workflows](docs/usage.md)
- [Architecture and API reference](docs/architecture.md)
- [Fulfillments (for adapters)](docs/fulfillments.md)
- [Releases](docs/releases.md)

## Ecosystem

Part of the Runtime Conditions org, https://github.com/runtimeconditions:

- [spec](https://github.com/runtimeconditions/spec): the Runtime Conditions specification
- [extensions](https://github.com/runtimeconditions/extensions): first-party extension definitions; profile extension URLs link here
- [runtime-conditions-crd](https://github.com/runtimeconditions/runtime-conditions-crd): the `RuntimeConditionsProfile` and `Fulfillment` CRDs and their Helm chart
- [rc-demos](https://github.com/runtimeconditions/rc-demos): demos, including the `cilium-policy` adapter fixture
- [rc-cli](https://github.com/runtimeconditions/rc-cli): CLI that generates and validates profiles
- [go-rc-profiler](https://github.com/runtimeconditions/go-rc-profiler), [java-rc-profiler](https://github.com/runtimeconditions/java-rc-profiler), [python-rc-profiler](https://github.com/runtimeconditions/python-rc-profiler): language profilers
- https://runtimeconditions.github.io: public reader guide

## Contributing

See the [Runtime Conditions organization contributing guidelines](https://github.com/runtimeconditions/.github/blob/main/CONTRIBUTING.md).

## License

[MIT](LICENSE)
