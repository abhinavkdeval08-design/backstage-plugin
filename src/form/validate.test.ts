import type { RuntimeConditionsProfile } from '../profiles';
import type { RuntimeConditionsExtensionDefinition } from './types';
import { validateAgainstExtensions } from './validate';

const ID = 'https://runtimeconditions.io/extensions/acme/api/1.0.0/runtimeconditions.extension.yaml';

const definition: RuntimeConditionsExtensionDefinition = {
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: { id: ID },
  spec: {
    schemas: [
      {
        id: 'api-http',
        appliesToKind: 'api',
        appliesToInterfaceType: 'http',
        schema: {
          type: 'object',
          properties: {
            interface: {
              type: 'object',
              properties: { operations: { type: 'array', contains: { const: 'GET' } } },
              anyOf: [{ required: ['operations'] }, { required: ['contract'] }],
            },
          },
        },
      },
    ],
  },
};

const profile = (iface: Record<string, unknown>): RuntimeConditionsProfile => ({
  metadata: { name: 'orders' },
  workload: { uri: 'https://github.com/acme/orders' },
  extensions: [ID],
  conditions: [{ kind: 'api', interface: { type: 'http', ...iface } }],
});

it('accepts a Condition its extension allows', () => {
  expect(validateAgainstExtensions(profile({ contract: 'openapi.yaml' }), [definition])).toEqual([]);
});

it('reports a requirement the form descriptors cannot express', () => {
  const errors = validateAgainstExtensions(profile({}), [definition]);
  expect(errors).toEqual([
    { path: 'conditions[0].interface', message: 'needs at least one of "operations", "contract"' },
  ]);
});

it('reports a failed contains once, without its items', () => {
  const errors = validateAgainstExtensions(profile({ operations: ['PUT', 'POST'] }), [definition]);
  expect(errors).toHaveLength(1);
  expect(errors[0].path).toBe('conditions[0].interface.operations');
});

it('skips schemas scoped to another interface type', () => {
  const other = profile({});
  other.conditions[0].interface.type = 'grpc';
  expect(validateAgainstExtensions(other, [definition])).toEqual([]);
});

it('does not pass a Profile whose extension was not loaded', () => {
  expect(validateAgainstExtensions(profile({}), [])[0].path).toBe('extensions');
});
