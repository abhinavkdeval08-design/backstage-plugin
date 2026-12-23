import {
  checkProfileName,
  disambiguatingExtension,
  findExtensionConflict,
  findInvalidInputs,
  InvalidInput,
} from './draft';
import type { ExtractedConditionForm, RuntimeConditionsExtensionDefinition } from './types';

const id = (name: string, version: string) =>
  `https://runtimeconditions.io/extensions/acme/${name}/${version}/runtimeconditions.extension.yaml`;

const definition = (
  extensionId: string,
  types: string[] = [],
  kinds: string[] = ['datastore'],
): RuntimeConditionsExtensionDefinition => ({
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: { id: extensionId },
  spec: {
    kinds: kinds.map(name => ({ name })),
    interfaceTypes: types.map(name => ({ name, targetKind: 'datastore' })),
    schemas: [],
  },
});

describe('findExtensionConflict', () => {
  it('allows extensions that define different things, and the same one twice', () => {
    const a = definition(id('a', '1.0.0'), ['sql']);
    const b = definition(id('b', '1.0.0'), ['kv']);
    expect(findExtensionConflict([a, b, a])).toBeUndefined();
  });

  it('rejects two versions of one extension, even without interface types', () => {
    expect(
      findExtensionConflict([definition(id('a', '1.0.0')), definition(id('a', '2.0.0'))]),
    ).toMatch('two versions of one extension');
  });

  it('rejects two extensions that define the same interface type for a kind', () => {
    expect(
      findExtensionConflict([
        definition(id('a', '1.0.0'), ['sql']),
        definition(id('b', '1.0.0'), ['sql']),
      ]),
    ).toMatch('"datastore · sql" is defined by both');
  });
});

describe('disambiguatingExtension', () => {
  const form = (extensionId: string) => ({ extensionId, kind: 'datastore' }) as ExtractedConditionForm;
  const a = definition(id('a', '1.0.0'));
  const b = definition(id('b', '1.0.0'));

  it('is not set while one extension defines the kind', () => {
    expect(disambiguatingExtension(form(a.metadata.id), [a, a])).toBeUndefined();
  });

  it('names the form extension when several define the kind', () => {
    expect(disambiguatingExtension(form(b.metadata.id), [a, b])).toBe(b.metadata.id);
  });
});

describe('checkProfileName', () => {
  it.each(['', 'orders', 'orders-api.v2'])('accepts "%s"', name => {
    expect(checkProfileName(name)).toBeUndefined();
  });

  it.each(['Orders', 'orders_api', '-orders', 'a'.repeat(254)])('rejects "%s"', name => {
    expect(checkProfileName(name)?.path).toBe('metadata.name');
  });
});

describe('findInvalidInputs', () => {
  it('reports each one where it sits', () => {
    const values = { interface: { list: ['ok', new InvalidInput('is not valid YAML')] } };
    expect(findInvalidInputs(values, 'conditions[0]')).toEqual([
      { path: 'conditions[0].interface.list[1]', message: 'is not valid YAML' },
    ]);
  });
});
