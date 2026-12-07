# Usage: critical-path workflows

## 1. Publish a profile for your codebase

Create a `RuntimeConditionsProfile` in each cluster where the codebase is deployed (dev, prod, federal, ...):

```yaml
apiVersion: runtimeconditions.io/v1alpha1
kind: RuntimeConditionsProfile
metadata:
  name: request-coordinator
  namespace: default
workload:
  uri: https://github.com/my-org/request-coordinator   # must equal the Component's source-location, minus "url:"
  version: v1.2.3                                        # optional
extensions:
  - https://runtimeconditions.io/extensions/rc/common-integrations/v1alpha1/runtimeconditions.extension.yaml
conditions:
  - name: available-stock-capability
    kind: api
    interface:
      type: http
      operations:
        - method: GET
          path: /items/{itemId}/availability
  - name: durable-request-history
    kind: datastore
    optional: true
    interface:
      type: relational
```

Apply it per cluster: `kubectl apply -f profile.yaml -n default --context <cluster>`.

**Correlation check:** the Component's catalog YAML must carry
`metadata.annotations.backstage.io/source-location: url:https://github.com/my-org/request-coordinator`.
The plugin strips `url:` and compares to `workload.uri` exactly.

## 2. See the deployment on the Component page

Open the Component in Backstage, then the **Runtime Conditions** tab. You get one card per matching profile in each cluster. Each card shows:

- the workload URI and cluster,
- the extensions, linked to their definition in the `runtimeconditions/extensions` repo when they follow the standard URL shape,
- a conditions table with columns: Name, Kind, Interface, Optional, "Fulfilled in" (N environments, or `none`).

Expanding a condition row shows every reported fulfillment: environment, resource kind, provider, reference, and automation tool. The reference links to the referenced component's Kubernetes tab when a resource has `provider: kubernetes` and a `componentRef`.

A condition with no reported fulfillment shows `none`. Fulfillment is never inferred.

## 3. Report a fulfillment from an adapter

Adapters (platform-side automation) report what fulfills a condition by creating a `Fulfillment` in the same cluster as the profile:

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

```bash
kubectl apply -f fulfillment.yaml --context <cluster>
```

The API server checks it against the CRD schema. Each adapter creates its own Fulfillment, so several adapters can report on the same condition and environment without overwriting each other. Rules, owner references, and the permissions adapters and Backstage need are in [Fulfillments](./fulfillments.md).

## 4. Check what was reported

```bash
kubectl get rcf -A --context <cluster>
kubectl get rcf -A --field-selector spec.profileName=request-coordinator --context <cluster>
```

The Backstage tab shows the same Fulfillments. If it says the CRD is not installed or Backstage is not allowed to list Fulfillments, install chart 0.2.0 or later (after a `helm upgrade`, apply the new CRDs as [Fulfillments](./fulfillments.md) shows) and grant the permissions in [Fulfillments](./fulfillments.md#permissions).
