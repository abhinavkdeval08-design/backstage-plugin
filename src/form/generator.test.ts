import { parse } from 'yaml';
import { extractConditionForms } from './catalog';
import {
  buildProfile,
  ProfileGenerationError,
  serializeProfileToYaml,
  generateProfileYaml,
} from './generator';
import type { ExtractedConditionForm, RuntimeConditionsExtensionDefinition } from './types';

const BASE_ID = 'https://runtimeconditions.io/extensions/rc/demo/v1/runtimeconditions.extension.yaml';
const ADDITIVE_ID =
  'https://runtimeconditions.io/extensions/rc/demo-config/v1/runtimeconditions.extension.yaml';

const baseExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: { id: BASE_ID, version: 'v1' },
  spec: {
    kinds: [{ name: 'api' }, { name: 'gpu' }, { name: 'mount' }, { name: 'queue' }],
    interfaceTypes: [
      { name: 'http', targetKind: 'api' },
      { name: 'device', targetKind: 'gpu' },
      { name: 'path', targetKind: 'mount' },
      { name: 'fifo', targetKind: 'queue' },
    ],
    schemas: [
      {
        id: 'api-http',
        appliesToKind: 'api',
        appliesToInterfaceType: 'http',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'api' },
            interface: {
              type: 'object',
              required: ['type', 'operations'],
              properties: {
                type: { const: 'http' },
                operations: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['method', 'path'],
                    properties: {
                      method: { enum: ['GET', 'POST'] },
                      path: { type: 'string', pattern: '^/' },
                    },
                  },
                },
                labels: { type: 'object', additionalProperties: { type: 'string' } },
              },
            },
          },
        },
      },
      {
        id: 'gpu-device',
        appliesToKind: 'gpu',
        appliesToInterfaceType: 'device',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'gpu' },
            interface: {
              type: 'object',
              required: ['type', 'count'],
              properties: {
                type: { const: 'device' },
                count: { type: 'integer', minimum: 1, maximum: 8 },
                memoryGiB: { type: 'number', minimum: 0 },
                vendor: { enum: ['nvidia', 'amd'] },
                shared: { type: 'boolean' },
              },
            },
          },
        },
      },
      {
        id: 'queue-fifo',
        appliesToKind: 'queue',
        appliesToInterfaceType: 'fifo',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'queue' },
            interface: {
              type: 'object',
              required: ['type', 'spec'],
              properties: {
                type: { const: 'fifo' },
                spec: {
                  type: 'object',
                  required: ['version'],
                  properties: { version: { const: 'v1' }, name: { type: 'string' } },
                },
              },
            },
          },
        },
      },
      {
        id: 'mount-path',
        appliesToKind: 'mount',
        appliesToInterfaceType: 'path',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'mount' },
            interface: {
              type: 'object',
              required: ['type', 'access'],
              properties: {
                type: { const: 'path' },
                access: { enum: ['read_only', 'read_write'] },
                persistence: { type: 'string' },
                path: { type: 'string' },
              },
              // Written against the interface object only.
              allOf: [
                {
                  if: { properties: { access: { const: 'read_write' } } },
                  then: { required: ['persistence'] },
                },
              ],
            },
            env: { type: 'array', items: { type: 'string' } },
          },
          // Written against the whole Condition.
          allOf: [
            {
              if: { not: { required: ['env'] } },
              then: { properties: { interface: { required: ['path'] } } },
            },
          ],
        },
      },
    ],
  },
};

const configExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: { id: ADDITIVE_ID, version: 'v1' },
  spec: {
    dependencies: [BASE_ID],
    conditionFields: [{ name: 'configuration', appliesToKinds: ['api'] }],
    schemas: [
      {
        id: 'configuration-shape',
        schema: {
          type: 'object',
          properties: {
            configuration: {
              oneOf: [
                {
                  type: 'object',
                  required: ['env'],
                  properties: {
                    env: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['property', 'name'],
                        properties: {
                          property: { enum: ['url', 'token'] },
                          name: { type: 'string', pattern: '^[A-Z_]+$' },
                          sensitive: { type: 'boolean' },
                        },
                      },
                    },
                  },
                },
                {
                  type: 'object',
                  required: ['file'],
                  properties: { file: { type: 'string' } },
                },
              ],
            },
          },
        },
      },
    ],
  },
};

const forms = extractConditionForms(configExtension, [baseExtension]);
const formFor = (kind: string, interfaceType: string): ExtractedConditionForm => {
  const form = forms.find(f => f.kind === kind && f.interfaceType === interfaceType);
  if (!form) throw new Error(`no form for ${kind}/${interfaceType}`);
  return form;
};

const apiForm = formFor('api', 'http');
const gpuForm = formFor('gpu', 'device');
const mountForm = formFor('mount', 'path');
const queueForm = formFor('queue', 'fifo');

function errorsOf(fn: () => unknown): { path: string; message: string }[] {
  try {
    fn();
  } catch (error) {
    if (error instanceof ProfileGenerationError) return error.errors;
    throw error;
  }
  throw new Error('expected a ProfileGenerationError');
}

const profileOf = (conditions: Parameters<typeof buildProfile>[0]['conditions']) =>
  buildProfile({ workloadUri: 'https://github.com/example-org/checkout-service', conditions });

describe('buildProfile', () => {
  it('builds a Profile with nested objects, lists, maps and a oneOf variant', () => {
    const profile = buildProfile({
      workloadUri: ' https://github.com/example-org/checkout-service.git ',
      workloadVersion: 'v1.2.3',
      conditions: [
        {
          form: apiForm,
          name: 'payments-api',
          optional: false,
          values: {
            interface: {
              operations: [{ method: 'POST', path: '/charge' }, {}],
              labels: { tier: 'gold' },
            },
            configuration: {
              env: [
                { property: 'url', name: 'PAYMENTS_API_URL' },
                { property: 'token', name: 'PAYMENTS_API_TOKEN', sensitive: 'true' },
              ],
            },
          },
        },
      ],
    });

    expect(profile).toEqual({
      metadata: { name: 'checkout-service' },
      workload: { uri: 'https://github.com/example-org/checkout-service.git', version: 'v1.2.3' },
      extensions: [BASE_ID, ADDITIVE_ID],
      conditions: [
        {
          name: 'payments-api',
          optional: false,
          kind: 'api',
          interface: {
            type: 'http',
            operations: [{ method: 'POST', path: '/charge' }],
            labels: { tier: 'gold' },
          },
          configuration: {
            env: [
              { property: 'url', name: 'PAYMENTS_API_URL' },
              { property: 'token', name: 'PAYMENTS_API_TOKEN', sensitive: true },
            ],
          },
        },
      ],
    });
  });

  it('picks the matching oneOf variant and reports when none match', () => {
    const base = { interface: { operations: [{ method: 'GET', path: '/x' }] } };
    const profile = profileOf([{ form: apiForm, values: { ...base, configuration: { file: 'a.env' } } }]);
    expect(profile.conditions[0].configuration).toEqual({ file: 'a.env' });

    const errors = errorsOf(() =>
      profileOf([{ form: apiForm, values: { ...base, configuration: { env: [{ property: 'nope' }] } } }]),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0].path).toBe('conditions[0].configuration');
    expect(errors[0].message).toContain('does not match any of the 2 allowed forms');
  });

  it('converts form strings and checks types, ranges, enums and patterns, reporting every problem', () => {
    const ok = profileOf([
      {
        form: gpuForm,
        values: { interface: { count: '2', memoryGiB: '16.5', vendor: 'nvidia', shared: 'false' } },
      },
    ]);
    expect(ok.conditions[0].interface).toEqual({
      type: 'device',
      count: 2,
      memoryGiB: 16.5,
      vendor: 'nvidia',
      shared: false,
    });

    const errors = errorsOf(() =>
      profileOf([
        { form: gpuForm, values: { interface: { count: '0', vendor: 'intel', shared: 'maybe' } } },
        { form: gpuForm, values: { interface: { count: 1.5 } } },
        { form: gpuForm, values: { interface: { count: '9' } } },
        { form: gpuForm, values: {} },
        {
          form: apiForm,
          values: { interface: { operations: [{ method: 'GET', path: 'no-slash' }] } },
        },
      ]),
    );
    expect(errors).toEqual([
      { path: 'conditions[0].interface.count', message: 'must be at least 1' },
      { path: 'conditions[0].interface.vendor', message: 'must be one of: nvidia, amd' },
      { path: 'conditions[0].interface.shared', message: 'must be true or false' },
      { path: 'conditions[1].interface.count', message: 'must be an integer' },
      { path: 'conditions[2].interface.count', message: 'must be at most 8' },
      { path: 'conditions[3].interface.count', message: 'is required' },
      {
        path: 'conditions[4].interface.operations[0].path',
        message: 'must match the pattern ^/',
      },
    ]);
  });

  it('rejects values for fields the extension does not define', () => {
    const errors = errorsOf(() =>
      profileOf([
        {
          form: gpuForm,
          values: { interface: { count: 1, color: 'red' }, extra: true },
        },
      ]),
    );
    expect(errors).toEqual([
      { path: 'conditions[0].interface.color', message: 'is not defined by this extension' },
      { path: 'conditions[0].extra', message: 'is not defined by this extension' },
    ]);
  });

  it('applies if/then rules written against the interface and against the Condition', () => {
    // Condition-level rule: without env, interface.path is required.
    // Interface-level rule: read_write needs persistence.
    const errors = errorsOf(() =>
      profileOf([{ form: mountForm, values: { interface: { access: 'read_write' } } }]),
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        {
          path: 'conditions[0].interface.persistence',
          message: 'is required with the values given for other fields',
        },
        {
          path: 'conditions[0].interface.path',
          message: 'is required with the values given for other fields',
        },
      ]),
    );

    const ok = profileOf([
      { form: mountForm, values: { interface: { access: 'read_only' }, env: ['MOUNT_PATH'] } },
      {
        form: mountForm,
        name: 'data',
        values: { interface: { access: 'read_write', persistence: 'ssd', path: '/data' } },
      },
    ]);
    expect(ok.conditions).toHaveLength(2);
  });

  it('collects the extensions of every form once, base first, and checks Condition names', () => {
    const profile = profileOf([
      { form: apiForm, name: 'a', values: { interface: { operations: [{ method: 'GET', path: '/' }] } } },
      { form: gpuForm, name: 'b', values: { interface: { count: 1 } } },
    ]);
    expect(profile.extensions).toEqual([BASE_ID, ADDITIVE_ID]);

    const errors = errorsOf(() =>
      profileOf([
        { form: gpuForm, name: 'gpu', values: { interface: { count: 1 } } },
        { form: gpuForm, name: ' gpu ', values: { interface: { count: 1 } } },
        { form: gpuForm, extension: 'https://example.com/other', values: { interface: { count: 1 } } },
      ]),
    );
    expect(errors).toEqual([
      { path: 'conditions[1].name', message: 'must be unique in the profile' },
      {
        path: 'conditions[2].extension',
        message: 'must be one of the extensions that define this Condition',
      },
    ]);
  });

  it('fills required constants itself and rejects a different value', () => {
    const filled = profileOf([
      { form: queueForm, values: { interface: { spec: { name: 'orders' } } } },
      { form: queueForm, values: {} },
    ]);
    expect(filled.conditions[0].interface).toEqual({ type: 'fifo', spec: { version: 'v1', name: 'orders' } });
    expect(filled.conditions[1].interface).toEqual({ type: 'fifo', spec: { version: 'v1' } });

    expect(
      errorsOf(() => profileOf([{ form: queueForm, values: { interface: { spec: { version: 'v2' } } } }])),
    ).toEqual([{ path: 'conditions[0].interface.spec.version', message: 'must be "v1"' }]);
  });

  it('rejects a __proto__ key instead of dropping it silently', () => {
    const labels = JSON.parse('{"__proto__": "x"}');
    const errs = errorsOf(() =>
      buildProfile({
        workloadUri: 'https://github.com/o/x',
        conditions: [
          {
            form: apiForm,
            name: 'a',
            values: { interface: { operations: [{ method: 'GET', path: '/a' }], labels } },
          },
        ],
      }),
    );
    expect(errs.some(e => e.message === 'is not an allowed key')).toBe(true);
  });

  it('requires a workload URI and names the Profile after it unless told otherwise', () => {
    expect(errorsOf(() => buildProfile({ workloadUri: '  ', conditions: [] }))).toEqual([
      { path: 'workload.uri', message: 'is required' },
    ]);
    expect(buildProfile({ workloadUri: 'https://github.com/o/My_Service/', conditions: [] }).metadata)
      .toEqual({ name: 'my-service' });
    expect(buildProfile({ workloadUri: 'https://github.com/o/repo.git/', conditions: [] }).metadata.name)
      .toBe('repo');
    expect(
      buildProfile({ workloadUri: 'https://github.com/o/x', name: ' custom ', conditions: [] })
        .metadata.name,
    ).toBe('custom');
  });
});

describe('serializeProfileToYaml', () => {
  const profile = profileOf([
    {
      form: apiForm,
      name: 'payments-api',
      values: {
        interface: { operations: [{ method: 'POST', path: '/charge' }] },
        configuration: { env: [{ property: 'token', name: 'API_TOKEN', sensitive: true }] },
      },
    },
    { form: gpuForm, optional: true, values: { interface: { count: 2, vendor: 'amd' } } },
  ]);

  it('emits the top-level fields in spec order and parses back to the same Profile', () => {
    const yaml = serializeProfileToYaml(profile);

    expect(Object.keys(parse(yaml))).toEqual([
      'apiVersion',
      'kind',
      'metadata',
      'workload',
      'extensions',
      'conditions',
    ]);
    expect(yaml).toMatch(/^apiVersion: runtimeconditions\.io\/v1alpha1\nkind: RuntimeConditionsProfile\n/);

    expect(parse(yaml)).toEqual({
      apiVersion: 'runtimeconditions.io/v1alpha1',
      kind: 'RuntimeConditionsProfile',
      ...profile,
    });
  });

  it('writes each Condition with name, optional and kind before the interface', () => {
    const yaml = serializeProfileToYaml(profile);
    expect(yaml).toContain('- name: payments-api\n    kind: api\n    interface:\n      type: http');
    expect(yaml).toContain('- optional: true\n    kind: gpu\n    interface:\n      type: device');
  });

  it('quotes strings that would otherwise read as other YAML types', () => {
    const tricky = buildProfile({
      workloadUri: 'https://github.com/o/x',
      conditions: [
        {
          form: apiForm,
          name: 'yes',
          values: {
            interface: { operations: [{ method: 'GET', path: '/a: b' }], labels: { n: '123', t: 'true' } },
          },
        },
      ],
    });
    const parsed = parse(serializeProfileToYaml(tricky));
    expect(parsed.conditions[0].name).toBe('yes');
    expect(parsed.conditions[0].interface.labels).toEqual({ n: '123', t: 'true' });
    expect(parsed.conditions[0].interface.operations[0].path).toBe('/a: b');
  });

  it('quotes yes/no/on/off so YAML 1.1 parsers keep them as strings', () => {
    const text = serializeProfileToYaml(
      buildProfile({
        workloadUri: 'https://github.com/o/x',
        conditions: [
          {
            form: apiForm,
            name: 'on',
            values: { interface: { operations: [{ method: 'GET', path: '/a' }], labels: { k: 'no' } } },
          },
        ],
      }),
    );
    expect(text).toContain('name: "on"');
    expect(text).toContain('k: "no"');
  });

  it('generateProfileYaml builds and serializes in one step', () => {
    const yaml = generateProfileYaml({
      workloadUri: 'https://github.com/example-org/checkout-service',
      conditions: [{ form: gpuForm, values: { interface: { count: 1 } } }],
    });
    expect(parse(yaml).metadata).toEqual({ name: 'checkout-service' });
  });
});
