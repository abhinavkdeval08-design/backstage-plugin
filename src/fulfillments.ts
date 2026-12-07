import type { KubernetesApi } from '@backstage/plugin-kubernetes-react';
import type { RuntimeConditionsProfile } from './profiles';

/** One resource that helps fulfill a Condition, as listed in a Fulfillment. */
export interface FulfillingResource {
  kind: string;
  provider: string;
  reference: string;
  componentRef?: string;
  automation?: { tool: string; reference?: string };
}

/** The spec of a Fulfillment (runtimeconditions.io/v1alpha1). */
export interface FulfillmentSpec {
  profileName: string;
  profileNamespace?: string;
  condition: string;
  environment: string;
  resources: FulfillingResource[];
}

/** A Fulfillment object, written by a platform adapter into the cluster. */
export interface Fulfillment {
  metadata: { name: string; namespace?: string };
  spec: FulfillmentSpec;
}

/** The Fulfillments of one profile in one cluster, or why they could not be read. */
export interface ProfileFulfillments {
  fulfillments: Fulfillment[];
  /** Set when the cluster did not return the Fulfillments, e.g. the CRD is missing or access is denied. */
  problem?: string;
}

export const FULFILLMENTS_PATH = '/apis/runtimeconditions.io/v1alpha1/fulfillments';

/** The proxy path that lists, in all namespaces, the Fulfillments that name a profile. */
export function fulfillmentsPath(profileName: string): string {
  return `${FULFILLMENTS_PATH}?fieldSelector=${encodeURIComponent(`spec.profileName=${profileName}`)}`;
}

/**
 * Whether a Fulfillment refers to the profile. It names the profile in
 * spec.profileNamespace, or in its own namespace when that is not set.
 */
export function refersTo(fulfillment: Fulfillment, profile: RuntimeConditionsProfile): boolean {
  const namespace = fulfillment.spec?.profileNamespace ?? fulfillment.metadata?.namespace;
  return (
    fulfillment.spec?.profileName === profile.metadata.name &&
    namespace === profile.metadata.namespace
  );
}

function describeFailure(status: number, cluster: string): string {
  if (status === 404) {
    return `The Fulfillment CRD is not installed in ${cluster}, so fulfillments cannot be shown.`;
  }
  if (status === 401 || status === 403) {
    return `Backstage is not allowed to list Fulfillments in ${cluster}. Grant its identity get and list on fulfillments.runtimeconditions.io in all namespaces, with a ClusterRoleBinding.`;
  }
  return `Could not list Fulfillments in ${cluster} (HTTP ${status}).`;
}

/** Lists the Fulfillments of a profile from the cluster it was found in, through the Kubernetes proxy. */
export async function fetchFulfillments(
  kubernetesApi: KubernetesApi,
  cluster: string,
  profile: RuntimeConditionsProfile,
): Promise<ProfileFulfillments> {
  const response = await kubernetesApi.proxy({
    clusterName: cluster,
    path: fulfillmentsPath(profile.metadata.name),
  });
  if (!response.ok) return { fulfillments: [], problem: describeFailure(response.status, cluster) };
  const body = await response.json();
  const items: Fulfillment[] = Array.isArray(body?.items) ? body.items : [];
  return { fulfillments: items.filter(item => refersTo(item, profile)) };
}
