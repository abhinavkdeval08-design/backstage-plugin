import {
  extractConditionForms,
  formatFieldLabel,
} from './catalog';
import {
  buildProfile,
  buildProfileCondition,
  serializeProfileToYaml,
} from './generator';
import { RuntimeConditionsExtensionDefinition } from './types';

const sampleGpuExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: {
    id: 'https://runtimeconditions.io/extensions/rc/gpu/0.1.0/runtimeconditions.extension.yaml',
    version: '0.1.0',
    description: 'Requires GPU hardware',
  },
  spec: {
    kinds: [{ name: 'rc.gpu', description: 'Requires GPU' }],
    interfaceTypes: [{ name: 'device', targetKind: 'rc.gpu' }],
    interfaceFields: [
      {
        name: 'count',
        targetKind: 'rc.gpu',
        targetType: 'device',
        description: 'Number of devices',
      },
      {
        name: 'minMemoryMiB',
        targetKind: 'rc.gpu',
        targetType: 'device',
        description: 'Memory per GPU in MiB',
      },
      {
        name: 'vendor',
        targetKind: 'rc.gpu',
        targetType: 'device',
        description: 'Hardware vendor',
      },
    ],
    fieldValues: [
      {
        field: 'interface.vendor',
        targetKind: 'rc.gpu',
        targetType: 'device',
        values: ['nvidia', 'amd', 'intel'],
        valueDescriptions: {
          nvidia: 'NVIDIA GPU hardware.',
          amd: 'AMD GPU hardware.',
          intel: 'Intel GPU hardware.',
        },
      },
    ],
    schemas: [
      {
        id: 'rc-gpu-device',
        appliesToKind: 'rc.gpu',
        appliesToInterfaceType: 'device',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'rc.gpu' },
            interface: {
              type: 'object',
              required: ['type', 'count'],
              properties: {
                type: { const: 'device' },
                count: {
                  type: 'integer',
                  minimum: 1,
                  description: 'Minimum number of whole GPU devices.',
                },
                minMemoryMiB: {
                  type: 'integer',
                  minimum: 1,
                  description: 'Minimum memory per GPU in mebibytes.',
                },
                vendor: {
                  enum: ['nvidia', 'amd', 'intel'],
                  description: 'Required GPU hardware vendor.',
                },
              },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
    ],
  },
};

// Extension with conditional rules (if access == read_write -> persistence; if no env -> path)
const sampleFileSystemExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: {
    id: 'https://runtimeconditions.io/extensions/rc/file-system/0.2.0/runtimeconditions.extension.yaml',
    version: '0.2.0',
    description: 'File system mounts',
  },
  spec: {
    kinds: [{ name: 'rc.file_system' }],
    interfaceTypes: [{ name: 'mount', targetKind: 'rc.file_system' }],
    conditionFields: [
      {
        name: 'env',
        appliesToKinds: ['rc.file_system'],
        appliesToInterfaceTypes: ['mount'],
        description: 'Environment variables for the path.',
      },
    ],
    interfaceFields: [
      {
        name: 'path',
        targetKind: 'rc.file_system',
        targetType: 'mount',
        description: 'Full path of folder.',
      },
      {
        name: 'access',
        targetKind: 'rc.file_system',
        targetType: 'mount',
        description: 'read_only or read_write.',
      },
      {
        name: 'persistence',
        targetKind: 'rc.file_system',
        targetType: 'mount',
        description: 'Required if access is read_write.',
      },
    ],
    schemas: [
      {
        id: 'file-system-mount',
        appliesToKind: 'rc.file_system',
        appliesToInterfaceType: 'mount',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'rc.file_system' },
            interface: {
              type: 'object',
              required: ['type', 'access'],
              properties: {
                type: { const: 'mount' },
                path: { type: 'string' },
                access: { enum: ['read_only', 'read_write'] },
                persistence: { type: 'string' },
              },
            },
            env: {
              type: 'array',
              description: 'Environment variables.',
            },
          },
          allOf: [
            {
              if: {
                properties: {
                  interface: {
                    properties: {
                      access: { const: 'read_write' },
                    },
                  },
                },
              },
              then: {
                properties: {
                  interface: {
                    required: ['persistence'],
                  },
                },
              },
            },
            {
              if: {
                not: {
                  required: ['env'],
                },
              },
              then: {
                properties: {
                  interface: {
                    required: ['path'],
                  },
                },
              },
            },
          ],
        },
      },
    ],
  },
};

const sampleNatsExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: {
    id: 'https://runtimeconditions.io/extensions/nats/service/0.2.0/runtimeconditions.extension.yaml',
    version: '0.2.0',
    description: 'NATS configuration input',
  },
  spec: {
    kinds: [{ name: 'nats.service' }],
    interfaceTypes: [{ name: 'service', targetKind: 'nats.service' }],
    conditionFields: [
      {
        name: 'configuration',
        appliesToKinds: ['nats.service'],
        appliesToInterfaceTypes: ['service'],
        description: 'NATS configuration settings',
      },
    ],
    schemas: [
      {
        id: 'nats-service-configuration',
        appliesToKind: 'nats.service',
        appliesToInterfaceType: 'service',
        schema: {
          type: 'object',
          properties: {
            configuration: {
              type: 'object',
              description: 'NATS environment configuration',
            },
          },
        },
      },
    ],
  },
};

describe('Catalog & Form Extraction', () => {
  it('formats acronym labels cleanly without breaking units or case', () => {
    expect(formatFieldLabel('minMemoryMiB')).toBe('Min Memory MiB');
    expect(formatFieldLabel('minMemoryGiB')).toBe('Min Memory GiB');
    expect(formatFieldLabel('cpuCores')).toBe('CPU Cores');
    expect(formatFieldLabel('workloadURI')).toBe('Workload URI');
    expect(formatFieldLabel('gpuVendor')).toBe('GPU Vendor');
    expect(formatFieldLabel('contentBasedDeduplication')).toBe('Content Based Deduplication');
  });

  it('extracts root conditionFields and does not falsely make conditional fields statically required', () => {
    const [form] = extractConditionForms(sampleFileSystemExtension);
    expect(form.fields).toBeDefined();

    const envField = form.fields.find(f => f.name === 'env');
    expect(envField).toBeDefined();
    expect(envField?.location).toBe('condition');

    // path and persistence must NOT be statically required
    const pathField = form.fields.find(f => f.name === 'path');
    expect(pathField?.required).toBe(false);

    const persistenceField = form.fields.find(f => f.name === 'persistence');
    expect(persistenceField?.required).toBe(false);

    // access IS statically required
    const accessField = form.fields.find(f => f.name === 'access');
    expect(accessField?.required).toBe(true);

    expect(form.conditionalRules).toHaveLength(2);
  });

  it('extracts properties when interface key is omitted', () => {
    const [form] = extractConditionForms(sampleNatsExtension);
    expect(form.fields).toHaveLength(1);
    expect(form.fields[0].name).toBe('configuration');
    expect(form.fields[0].location).toBe('condition');
  });
});

describe('Validation & Generation Engine', () => {
  it('rejects numbers below minimum for both number and string inputs', () => {
    const [gpuForm] = extractConditionForms(sampleGpuExtension);

    // number 0 rejected by minimum: 1
    expect(() =>
      buildProfileCondition({
        kind: 'rc.gpu',
        interfaceType: 'device',
        fields: gpuForm.fields,
        values: { count: 0 },
      }),
    ).toThrow(/must be at least 1/i);

    // string "0" rejected by minimum: 1
    expect(() =>
      buildProfileCondition({
        kind: 'rc.gpu',
        interfaceType: 'device',
        fields: gpuForm.fields,
        values: { count: '0' },
      }),
    ).toThrow(/must be at least 1/i);

    // float 2.5 rejected
    expect(() =>
      buildProfileCondition({
        kind: 'rc.gpu',
        interfaceType: 'device',
        fields: gpuForm.fields,
        values: { count: 2.5 },
      }),
    ).toThrow(/must be a valid integer/i);

    // whitespace rejected
    expect(() =>
      buildProfileCondition({
        kind: 'rc.gpu',
        interfaceType: 'device',
        fields: gpuForm.fields,
        values: { count: '   ' },
      }),
    ).toThrow(/is required/i);
  });

  it('handles boolean strings accurately', () => {
    const [gpuForm] = extractConditionForms(sampleGpuExtension);

    const cond = buildProfileCondition({
      kind: 'rc.gpu',
      interfaceType: 'device',
      optional: ('false' as unknown as boolean),
      fields: gpuForm.fields,
      values: { count: 1 },
    });

    expect(cond.optional).toBe(false);
  });

  it('strictly requires interfaceType and does not silently default', () => {
    const [gpuForm] = extractConditionForms(sampleGpuExtension);

    expect(() =>
      buildProfileCondition({
        kind: 'rc.gpu',
        interfaceType: '',
        fields: gpuForm.fields,
        values: { count: 1 },
      }),
    ).toThrow(/interfaceType is required/i);
  });

  it('evaluates conditional requirements accurately (accepts valid env-only profile)', () => {
    const [fsForm] = extractConditionForms(sampleFileSystemExtension);

    // 1. Valid env-only profile: access = read_only, env is provided, path is omitted -> SUCCESS!
    const cond = buildProfileCondition({
      kind: 'rc.file_system',
      interfaceType: 'mount',
      fields: fsForm.fields,
      conditionalRules: fsForm.conditionalRules,
      values: {
        access: 'read_only',
        env: ['DATA_DIR'],
      },
    });

    expect(cond.interface.access).toBe('read_only');
    expect(cond.interface.path).toBeUndefined();
    expect((cond as Record<string, unknown>).env).toEqual(['DATA_DIR']);

    // 2. access = read_write without persistence -> REJECTED!
    expect(() =>
      buildProfileCondition({
        kind: 'rc.file_system',
        interfaceType: 'mount',
        fields: fsForm.fields,
        conditionalRules: fsForm.conditionalRules,
        values: {
          access: 'read_write',
          env: ['DATA_DIR'],
        },
      }),
    ).toThrow(/persistence/i);

    // 3. Neither env nor path provided -> REJECTED!
    expect(() =>
      buildProfileCondition({
        kind: 'rc.file_system',
        interfaceType: 'mount',
        fields: fsForm.fields,
        conditionalRules: fsForm.conditionalRules,
        values: {
          access: 'read_only',
        },
      }),
    ).toThrow(/path/i);
  });

  it('safely formats YAML without coercing version numbers or special strings', () => {
    const profile = buildProfile({
      name: 'test: special # comment',
      workloadUri: 'https://example.com/workload?a=1&b=2',
      workloadVersion: '1.0',
      conditions: [
        {
          kind: 'rc.gpu',
          interfaceType: 'device',
          name: 'name: with "quotes" and \\backslashes\\',
          fields: [
            {
              name: 'count',
              path: 'interface.count',
              location: 'interface',
              label: 'Count',
              description: 'GPU Count',
              type: 'integer',
              required: true,
            },
          ],
          values: {
            count: 1,
          },
        },
      ],
    });

    const yaml = serializeProfileToYaml(profile);

    // Version "1.0" must be quoted to avoid being parsed as number 1
    expect(yaml).toContain('version: "1.0"');

    // Name with special chars must be quoted
    expect(yaml).toContain('name: "test: special # comment"');

    // Condition name with quotes and backslashes must be safely escaped
    expect(yaml).toContain('\\"quotes\\"');
    expect(yaml).toContain('backslashes');

    // No [object Object]
    expect(yaml).not.toContain('[object Object]');
  });
});
