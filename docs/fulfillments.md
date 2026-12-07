# Fulfillments (for adapters)

A platform adapter reports which resources fulfill a Condition by creating a
`Fulfillment` object in the cluster where the profile is. The plugin only reads
Fulfillments. It never writes them, and it never infers fulfillment: a Condition
with no Fulfillment shows `none`.

The `Fulfillment` CRD comes from
[runtime-conditions-crd](https://github.com/runtimeconditions/runtime-conditions-crd),
in the same Helm chart as the `RuntimeConditionsProfile` CRD (chart 0.2.0 or
later). Its schema is the contract for adapters. It needs Kubernetes 1.33 or
later.

If the chart is already installed from an older version, `helm upgrade` does not add
new CRDs. Apply them yourself:

```
helm show crds oci://ghcr.io/runtimeconditions/charts/runtime-conditions-crd --version 0.2.0 \
  | kubectl apply --server-side --force-conflicts -f -
```

## Report a fulfillment

Create a `Fulfillment` next to the resources the adapter created:

```yaml
apiVersion: runtimeconditions.io/v1alpha1
kind: Fulfillment
metadata:
  name: request-coordinator-available-stock-capability-dev
  namespace: default   # the profile's namespace, or set spec.profileNamespace
spec:
  profileName: request-coordinator
  condition: available-stock-capability
  environment: dev
  resources:
    - kind: CiliumNetworkPolicy
      provider: kubernetes
      reference: applications/request-coordinator-egress
      componentRef: component:default/inventory-service
      automation:
        tool: kratix
        reference: cnp-promise
```

```sh
kubectl apply -f fulfillment.yaml --context <cluster>
```

Rules (the API server rejects objects that break the schema):

- `profileName`, `condition`, `environment`, and a non-empty `resources` list
  are required. Each resource needs `kind`, `provider`, and `reference`.
- The Fulfillment refers to the profile named `profileName` in
  `profileNamespace`, or in the Fulfillment's own namespace when
  `profileNamespace` is not set, in the same cluster.
- `condition` is the Condition's `name`, copied exactly. A Condition without a
  name cannot be reported.
- `environment` is a free-form label, e.g. `dev` or `production`. The plugin
  counts distinct environments per Condition.
- `resources` is always a list. One Condition is often fulfilled by several
  resources, e.g. a database, a `Secret`, and a `CiliumNetworkPolicy`.
- `reference` uniquely identifies the resource in its environment: `namespace/name`
  for Kubernetes, an ARN for AWS. Never put secret values in a Fulfillment.
- `provider` and `automation.tool` are free-form, not enums.
- `componentRef` and `automation` are optional. When a resource has
  `provider: kubernetes` and a `componentRef`, the plugin links its reference to
  that component's Kubernetes tab.

Several adapters can report on the same Condition and environment. Each one
creates its own Fulfillment with a unique name, e.g.
`<profile>-<condition>-<environment>-<adapter>`, and the plugin shows the
resources of all of them.

## Keep Fulfillments current

- To update a report, update the adapter's own Fulfillment (`kubectl apply`).
- Set an owner reference on the Fulfillment to the resource the adapter
  created, so Kubernetes deletes the report together with the resource. The
  owner must be in the same namespace or be cluster-scoped.
- Fulfillments are stored in the cluster, so they survive Backstage restarts
  and any tool can read them: `kubectl get rcf -A`.

## Permissions

- **Adapters** need `get`, `create`, `patch`, `update`, and `delete` on
  `fulfillments.runtimeconditions.io`. The chart's
  `runtimeconditions-fulfillment-editor-role` ClusterRole gives that. Bind it in
  a namespace with a RoleBinding to limit where an adapter can report.
- **Backstage** needs `get` and `list` on `fulfillments.runtimeconditions.io` in
  every cluster it reads profiles from, in all namespaces. Bind the chart's
  `runtimeconditions-fulfillment-viewer-role` ClusterRole with a
  ClusterRoleBinding (a RoleBinding is not enough, because the plugin lists in
  all namespaces) to the identity Backstage uses for that cluster, usually its
  service account. The profiles
  need the same: `get` and `list` on `runtimeconditionsprofiles.runtimeconditions.io`.
- A Fulfillment in another namespace than its profile is a claim the profile's
  owners did not make. Limit who can create Fulfillments with RBAC.

## How the plugin reads them

For each profile card, the plugin lists Fulfillments in all namespaces of that
cluster through the Kubernetes plugin's proxy, filtered on the server by
profile name:

```
GET /apis/runtimeconditions.io/v1alpha1/fulfillments?fieldSelector=spec.profileName=<profile>
```

It keeps the ones that refer to the profile's namespace, as described above.
If the CRD is not installed, or Backstage may not list Fulfillments, the card
says so and the "Fulfilled in" column shows `unknown`.
