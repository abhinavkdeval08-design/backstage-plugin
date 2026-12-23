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

### Or build it with the form

1. An admin lists at least one catalog in `app-config.yaml`:

   ```yaml
   runtimeConditions:
     catalogs:
       - url: https://github.com/runtimeconditions/extensions/tree/main/catalog
   ```

   The Backstage `connect-src` content security policy has to allow `https://api.github.com` and `https://raw.githubusercontent.com`.

2. Open the Component, then the **Runtime Conditions** tab, and click **Create profile**.
3. Pick an extension and version, add one or more conditions, and fill in their fields.
4. Click **Generate YAML** and download the file. The form does not save it; apply or commit it yourself.

## 2. See the deployment on the Component page

Open the Component in Backstage, then the **Runtime Conditions** tab. You get one card per matching profile in each cluster. Each card shows:

- the workload URI and cluster,
- the extensions, linked to their definition in the `runtimeconditions/extensions` repo when they follow the standard URL shape,
- a conditions table with columns: Name, Kind, Interface, Optional, "Fulfilled in" (N environments, or `none`).

Expanding a condition row shows every reported fulfillment: environment, resource kind, provider, reference, and automation tool. The reference links to the referenced component's Kubernetes tab when a resource has `provider: kubernetes` and a `componentRef`.

A condition with no reported fulfillment shows `none`. Fulfillment is never inferred.

## 3. Report a fulfillment from an adapter

Adapters (platform-side automation) report what fulfills a condition by creating a `RuntimeConditionsFulfillment` in the profile's namespace:

```yaml
apiVersion: runtimeconditions.io/v1alpha1
kind: RuntimeConditionsFulfillment
metadata:
  name: request-coordinator-available-stock-capability-dev
  namespace: default
spec:
  profileName: request-coordinator
  condition: available-stock-capability
  environment: dev
  resources:
    - kind: CiliumNetworkPolicy
      provider: kubernetes
      reference: applications/request-coordinator-egress
```

Apply it per cluster: `kubectl apply -f fulfillment.yaml --context <cluster>`.

The rules, and the permissions adapters and Backstage need, are in the [CRD repo README](https://github.com/runtimeconditions/runtime-conditions-crd#readme).

## 4. Check what was reported

```bash
kubectl get runtimeconditionsfulfillments -A --context <cluster>
kubectl get runtimeconditionsfulfillments -A --field-selector spec.profileName=request-coordinator --context <cluster>
```

The Backstage tab shows the same fulfillments. If it says the CRD is not installed or Backstage is not allowed to list them, install chart 0.3.0 or later and grant the permissions, as the [CRD repo README](https://github.com/runtimeconditions/runtime-conditions-crd#readme) shows.
