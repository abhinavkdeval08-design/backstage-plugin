import type { KubernetesApi } from '@backstage/plugin-kubernetes-react';
import {
  fetchFulfillments,
  fulfillmentsPath,
  refersTo,
  RuntimeConditionsFulfillment,
} from './fulfillments';
import { RuntimeConditionsProfile } from './profiles';

const profile: RuntimeConditionsProfile = {
  metadata: { name: 'request-coordinator', namespace: 'applications' },
  workload: { uri: 'https://github.com/my-org/request-coordinator' },
  extensions: [],
  conditions: [{ name: 'available-stock-capability', kind: 'api', interface: { type: 'http' } }],
};

function fulfillment(
  name: string,
  namespace: string,
  spec: Partial<RuntimeConditionsFulfillment['spec']> = {},
): RuntimeConditionsFulfillment {
  return {
    metadata: { name, namespace },
    spec: {
      profileName: 'request-coordinator',
      condition: 'available-stock-capability',
      environment: 'dev',
      resources: [
        {
          kind: 'CiliumNetworkPolicy',
          provider: 'kubernetes',
          reference: 'applications/request-coordinator-egress',
        },
      ],
      ...spec,
    },
  };
}

/** A KubernetesApi whose proxy answers with one response and records each call. */
function kubernetesApi(response: Response) {
  const calls: { clusterName: string; path: string }[] = [];
  const api = {
    proxy: async (request: { clusterName: string; path: string }) => {
      calls.push(request);
      return response;
    },
  } as unknown as KubernetesApi;
  return { api, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('fulfillmentsPath', () => {
  it('asks the cluster to filter by profile name with a field selector', () => {
    expect(fulfillmentsPath('request-coordinator')).toBe(
      '/apis/runtimeconditions.io/v1alpha1/runtimeconditionsfulfillments?fieldSelector=spec.profileName%3Drequest-coordinator',
    );
  });
});

describe('refersTo', () => {
  it('matches a fulfillment in the profile namespace', () => {
    expect(refersTo(fulfillment('a', 'applications'), profile)).toBe(true);
  });

  it('matches a fulfillment in another namespace that names the profile namespace', () => {
    expect(
      refersTo(fulfillment('a', 'platform', { profileNamespace: 'applications' }), profile),
    ).toBe(true);
  });

  it('does not match a profile of the same name in another namespace', () => {
    expect(refersTo(fulfillment('a', 'other-team'), profile)).toBe(false);
    expect(
      refersTo(fulfillment('a', 'applications', { profileNamespace: 'other-team' }), profile),
    ).toBe(false);
  });

  it('does not match another profile', () => {
    expect(refersTo(fulfillment('a', 'applications', { profileName: 'other' }), profile)).toBe(
      false,
    );
  });
});

describe('fetchFulfillments', () => {
  it('lists fulfillments from the cluster the profile was found in and keeps those that refer to it', async () => {
    const { api, calls } = kubernetesApi(
      jsonResponse({
        items: [
          fulfillment('ours', 'applications'),
          fulfillment('ours-from-platform', 'platform', { profileNamespace: 'applications' }),
          fulfillment('same-name-other-namespace', 'other-team'),
        ],
      }),
    );
    const result = await fetchFulfillments(api, 'dev-cluster', profile);
    expect(calls).toEqual([
      { clusterName: 'dev-cluster', path: fulfillmentsPath('request-coordinator') },
    ]);
    expect(result.problem).toBeUndefined();
    expect(result.fulfillments.map(f => f.metadata.name)).toEqual([
      'ours',
      'ours-from-platform',
    ]);
  });

  it('keeps every resource of a fulfillment, and the fulfillments of several adapters for one condition', async () => {
    const database = fulfillment('request-history-database', 'applications', {
      condition: 'durable-request-history',
      resources: [
        { kind: 'Deployment', provider: 'kubernetes', reference: 'applications/postgres' },
        {
          kind: 'CiliumNetworkPolicy',
          provider: 'kubernetes',
          reference: 'applications/postgres-ingress',
        },
        {
          kind: 'Secret',
          provider: 'kubernetes',
          reference: 'applications/postgres-credentials',
          automation: { tool: 'kratix', reference: 'postgres-promise' },
        },
      ],
    });
    const certificate = fulfillment('request-history-certificate', 'applications', {
      condition: 'durable-request-history',
      resources: [
        { kind: 'Certificate', provider: 'kubernetes', reference: 'applications/postgres-tls' },
      ],
    });
    const { api } = kubernetesApi(jsonResponse({ items: [database, certificate] }));
    const result = await fetchFulfillments(api, 'dev-cluster', profile);
    expect(result.fulfillments).toEqual([database, certificate]);
    expect(result.fulfillments.flatMap(f => f.spec.resources.map(r => r.kind))).toEqual([
      'Deployment',
      'CiliumNetworkPolicy',
      'Secret',
      'Certificate',
    ]);
  });

  it('returns no fulfillments when the list is empty', async () => {
    const { api } = kubernetesApi(jsonResponse({ items: [] }));
    expect(await fetchFulfillments(api, 'dev-cluster', profile)).toEqual({ fulfillments: [] });
  });

  it('explains a missing CRD', async () => {
    const { api } = kubernetesApi(jsonResponse({}, 404));
    const result = await fetchFulfillments(api, 'dev-cluster', profile);
    expect(result.fulfillments).toEqual([]);
    expect(result.problem).toMatch(/RuntimeConditionsFulfillment CRD is not installed in dev-cluster/);
  });

  it('explains missing permissions', async () => {
    const { api } = kubernetesApi(jsonResponse({}, 403));
    const result = await fetchFulfillments(api, 'dev-cluster', profile);
    expect(result.problem).toMatch(/not allowed to list RuntimeConditionsFulfillments in dev-cluster/);
  });

  it('reports any other failure with its status', async () => {
    const { api } = kubernetesApi(jsonResponse({}, 500));
    const result = await fetchFulfillments(api, 'dev-cluster', profile);
    expect(result.problem).toMatch(/HTTP 500/);
  });
});
