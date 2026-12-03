import {
  extractConditionForms,
  formatFieldLabel,
  parseExtensionDefinition,
  resolveExtensionChain,
} from './catalog';
import type { JSONSchema7 } from 'json-schema';
import {
  RuntimeConditionsExtensionDefinition,
} from './types';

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
  it('preserves field names as labels for developer familiarity', () => {
    expect(formatFieldLabel('minMemory')).toBe('minMemory');
    expect(formatFieldLabel('read_only')).toBe('read_only');
    expect(formatFieldLabel('contentBasedDeduplication')).toBe('contentBasedDeduplication');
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
const sampleApiHttpExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: {
    id: 'https://runtimeconditions.io/extensions/rc/common-integrations/v1alpha4/runtimeconditions.extension.yaml',
    version: 'v1alpha4',
    description: 'Common integrations',
  },
  spec: {
    kinds: [{ name: 'api' }],
    interfaceTypes: [{ name: 'http', targetKind: 'api' }],
    schemas: [
      {
        id: 'api-http-interface',
        appliesToKind: 'api',
        appliesToInterfaceType: 'http',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'api' },
            interface: {
              type: 'object',
              required: ['type'],
              properties: {
                type: { const: 'http' },
                spec: {
                  type: 'object',
                  required: ['format', 'uri'],
                  properties: {
                    format: {
                      const: 'openapi',
                      description: 'Format of the API document.',
                    },
                    uri: {
                      type: 'string',
                      description: 'Where the API document can be found.',
                    },
                    version: {
                      type: 'string',
                      pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+$',
                    },
                  },
                },
                operations: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['method', 'path'],
                    properties: {
                      method: { enum: ['GET', 'POST', 'DELETE'] },
                      path: { type: 'string' },
                      requestBodySchema: {
                        $ref: '#/$defs/simpleSchema',
                        description: 'Shape of the request body.',
                      },
                    },
                  },
                },
              },
            },
          },
          $defs: {
            simpleSchema: {
              oneOf: [
                {
                  type: 'string',
                  enum: ['string', 'number', 'integer', 'boolean', 'null'],
                },
                {
                  type: 'object',
                  additionalProperties: { $ref: '#/$defs/simpleSchema' },
                },
                {
                  type: 'array',
                  items: { $ref: '#/$defs/simpleSchema' },
                },
              ],
            },
          },
        },
      },
    ],
  },
};

const sampleS3BucketExtension: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: {
    id: 'https://runtimeconditions.io/extensions/aws/s3/0.2.0/runtimeconditions.extension.yaml',
    version: '0.2.0',
  },
  spec: {
    kinds: [{ name: 'aws.s3' }],
    interfaceTypes: [{ name: 'bucket', targetKind: 'aws.s3' }],
    schemas: [
      {
        id: 'aws-s3-bucket-interface',
        appliesToKind: 'aws.s3',
        appliesToInterfaceType: 'bucket',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'aws.s3' },
            interface: {
              type: 'object',
              required: ['type', 'operations'],
              properties: {
                type: { const: 'bucket' },
                operations: {
                  type: 'array',
                  items: {
                    oneOf: [
                      {
                        type: 'object',
                        required: ['name'],
                        properties: { name: { const: 'AbortMultipartUpload' } },
                      },
                      {
                        type: 'object',
                        required: ['name', 'role'],
                        properties: {
                          name: { const: 'CopyObject' },
                          role: { enum: ['destination', 'source'] },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    ],
  },
};

describe('Recursive Object, Array, and $ref Extraction', () => {
  it('recursively extracts nested object properties and const fields', () => {
    const [form] = extractConditionForms(sampleApiHttpExtension);
    const specField = form.fields.find(f => f.name === 'spec');

    expect(specField?.type).toBe('object');
    expect(specField?.children).toHaveLength(3);

    const formatField = specField?.children?.find(c => c.name === 'format');
    expect(formatField?.constValue).toBe('openapi');
    expect(formatField?.path).toBe('interface.spec.format');
    expect(formatField?.required).toBe(true);

    const uriField = specField?.children?.find(c => c.name === 'uri');
    expect(uriField?.type).toBe('string');
    expect(uriField?.required).toBe(true);

    const versionField = specField?.children?.find(c => c.name === 'version');
    expect(versionField?.required).toBe(false);
    expect(versionField?.pattern).toBe('^[0-9]+\\.[0-9]+\\.[0-9]+$');
  });

  it('recursively extracts array item descriptors and guards self-recursive $ref cycles', () => {
    const [form] = extractConditionForms(sampleApiHttpExtension);
    const opsField = form.fields.find(f => f.name === 'operations');

    expect(opsField?.type).toBe('array');
    expect(opsField?.itemDescriptor?.type).toBe('object');

    const opChildren = opsField?.itemDescriptor?.children ?? [];
    const methodField = opChildren.find(c => c.name === 'method');
    expect(methodField?.type).toBe('enum');
    expect(methodField?.required).toBe(true);
    expect(methodField?.enumOptions?.map(o => o.value)).toEqual(['GET', 'POST', 'DELETE']);

    const bodySchemaField = opChildren.find(c => c.name === 'requestBodySchema');
    expect(bodySchemaField?.description).toBe('Shape of the request body.');
    expect(bodySchemaField?.variants).toHaveLength(3);

    const arrayVariant = bodySchemaField?.variants?.[2];
    expect(arrayVariant?.type).toBe('array');
    expect(arrayVariant?.itemDescriptor?.isRecursiveRef).toBe(true);
  });

  it('extracts oneOf variants inside array items', () => {
    const [form] = extractConditionForms(sampleS3BucketExtension);
    const opsField = form.fields.find(f => f.name === 'operations');

    expect(opsField?.type).toBe('array');
    const itemVariants = opsField?.itemDescriptor?.variants ?? [];
    expect(itemVariants).toHaveLength(2);

    const copyVariant = itemVariants[1];
    expect(copyVariant.type).toBe('object');
    expect(copyVariant.children?.find(c => c.name === 'name')?.constValue).toBe('CopyObject');
    expect(copyVariant.children?.find(c => c.name === 'role')?.enumOptions?.map(o => o.value)).toEqual([
      'destination',
      'source',
    ]);
  });
});

const mkExt = (
  schema: JSONSchema7,
  extra: Partial<RuntimeConditionsExtensionDefinition['spec']> = {},
): RuntimeConditionsExtensionDefinition => ({
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: { id: 'test' },
  spec: {
    kinds: [{ name: 'k' }],
    interfaceTypes: [{ name: 't', targetKind: 'k' }],
    schemas: [{ id: 's', appliesToKind: 'k', appliesToInterfaceType: 't', schema }],
    ...extra,
  },
});

describe('Map values, nullable types, $ref interface, variant paths', () => {
  it('extracts additionalProperties as mapValueDescriptor (aws/sqs tags shape)', () => {
    const [form] = extractConditionForms(
      mkExt({
        type: 'object',
        properties: {
          kind: { const: 'k' },
          interface: {
            type: 'object',
            properties: {
              tags: {
                type: 'object',
                additionalProperties: { type: 'string', description: 'A tag value' },
              },
            },
          },
        },
      }),
    );
    const tags = form.fields.find(f => f.name === 'tags');
    expect(tags?.type).toBe('object');
    expect(tags?.mapValueDescriptor?.type).toBe('string');
    expect(tags?.mapValueDescriptor?.path).toBe('interface.tags{}');
  });

  it('picks the first non-null type for nullable array types', () => {
    const [form] = extractConditionForms(
      mkExt({
        type: 'object',
        properties: {
          kind: { const: 'k' },
          interface: { type: 'object', properties: { a: { type: ['null', 'integer'] } } },
        },
      }),
    );
    expect(form.fields[0].type).toBe('integer');
  });

  it('keeps required fields when interface is a $ref', () => {
    const [form] = extractConditionForms(
      mkExt({
        type: 'object',
        properties: { kind: { const: 'k' }, interface: { $ref: '#/$defs/I' } },
        $defs: { I: { type: 'object', required: ['a'], properties: { a: { type: 'string' } } } },
      }),
    );
    expect(form.fields.find(f => f.name === 'a')?.required).toBe(true);
  });

  it('gives variants unique paths while children keep the canonical data path', () => {
    const [form] = extractConditionForms(sampleS3BucketExtension);
    const variants = form.fields.find(f => f.name === 'operations')?.itemDescriptor?.variants ?? [];
    expect(variants.map(v => v.path)).toEqual(['interface.operations[]#0', 'interface.operations[]#1']);
    expect(variants[1].children?.find(c => c.name === 'role')?.path).toBe('interface.operations[].role');
  });

  it('matches fieldValues descriptions for variant children by canonical path', () => {
    const ext = mkExt(sampleS3BucketExtension.spec.schemas[0].schema, {
      kinds: [{ name: 'aws.s3' }],
      interfaceTypes: [{ name: 'bucket', targetKind: 'aws.s3' }],
      fieldValues: [
        {
          field: 'interface.operations[].role',
          targetKind: 'aws.s3',
          targetType: 'bucket',
          values: ['destination', 'source'],
          valueDescriptions: { source: 'Where the object is read from.' },
        },
      ],
    });
    ext.spec.schemas[0].appliesToKind = 'aws.s3';
    ext.spec.schemas[0].appliesToInterfaceType = 'bucket';

    const [form] = extractConditionForms(ext);
    const variants = form.fields.find(f => f.name === 'operations')?.itemDescriptor?.variants ?? [];
    const role = variants[1].children?.find(c => c.name === 'role');
    expect(role?.enumOptions?.find(o => o.value === 'source')?.description).toBe(
      'Where the object is read from.',
    );
  });

  it('records which $ref a recursive stub points back to', () => {
    const [form] = extractConditionForms(sampleApiHttpExtension);
    const body = form.fields
      .find(f => f.name === 'operations')
      ?.itemDescriptor?.children?.find(c => c.name === 'requestBodySchema');
    expect(body?.variants?.[2].itemDescriptor?.recursiveRef).toBe('#/$defs/simpleSchema');
    expect(body?.variants?.[1].mapValueDescriptor?.isRecursiveRef).toBe(true);
    expect(body?.variants?.[1].mapValueDescriptor?.recursiveRef).toBe('#/$defs/simpleSchema');
  });
});

describe('spec.dependencies parsing & chain resolution', () => {
  const additiveExt: RuntimeConditionsExtensionDefinition = {
    apiVersion: 'runtimeconditions.io/v1alpha1',
    kind: 'RuntimeConditionsExtensionDefinition',
    metadata: { id: 'additive-ext' },
    spec: { dependencies: ['base-ext'], schemas: [] },
  };

  it('parses additive extensions that declare spec.dependencies without spec.kinds or spec.interfaceTypes', () => {
    const parsed = parseExtensionDefinition(additiveExt);
    expect(parsed.metadata.id).toBe('additive-ext');
    expect(parsed.spec.kinds).toBeUndefined();
    expect(parsed.spec.interfaceTypes).toBeUndefined();
    expect(parsed.spec.dependencies).toHaveLength(1);
  });

  it('rejects standalone extensions missing spec.kinds when spec.dependencies is omitted', () => {
    expect(() =>
      parseExtensionDefinition({
        apiVersion: 'runtimeconditions.io/v1alpha1',
        kind: 'RuntimeConditionsExtensionDefinition',
        metadata: { id: 'bad-ext' },
        spec: { schemas: [] },
      }),
    ).toThrow('Extension definition missing spec.kinds array');
  });

  it('resolves transitive chains base-first and detects cycles or missing deps', () => {
    const baseExt = mkExt({ type: 'object' });
    baseExt.metadata.id = 'ext-a';
    const midExt: RuntimeConditionsExtensionDefinition = {
      apiVersion: 'runtimeconditions.io/v1alpha1',
      kind: 'RuntimeConditionsExtensionDefinition',
      metadata: { id: 'ext-b' },
      spec: { dependencies: [{ id: 'ext-a', version: '0.1.0' }], schemas: [] },
    };
    const leafExt: RuntimeConditionsExtensionDefinition = {
      apiVersion: 'runtimeconditions.io/v1alpha1',
      kind: 'RuntimeConditionsExtensionDefinition',
      metadata: { id: 'ext-c' },
      spec: { dependencies: ['ext-b'], schemas: [] },
    };

    const chain = resolveExtensionChain(leafExt, [midExt, baseExt]);
    expect(chain.map(e => e.metadata.id)).toEqual(['ext-a', 'ext-b', 'ext-c']);

    expect(() => resolveExtensionChain(leafExt, [midExt])).toThrow(
      'Missing dependency "ext-a" required by "ext-b"',
    );

    const cyclicA: RuntimeConditionsExtensionDefinition = {
      ...midExt,
      metadata: { id: 'cyc-a' },
      spec: { dependencies: ['cyc-b'], schemas: [] },
    };
    const cyclicB: RuntimeConditionsExtensionDefinition = {
      ...midExt,
      metadata: { id: 'cyc-b' },
      spec: { dependencies: ['cyc-a'], schemas: [] },
    };
    expect(() => resolveExtensionChain(cyclicA, [cyclicB])).toThrow(
      'Circular extension dependency detected: cyc-a -> cyc-b -> cyc-a',
    );
  });
});
