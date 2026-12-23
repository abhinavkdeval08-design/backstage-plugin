/**
 * Checks a finished Profile against the JSON Schemas of the extensions it declares. The form
 * descriptors cannot express every keyword (`anyOf` requirements, `contains`, `minItems`), so
 * this is what stops a Profile the extensions would reject. The validator does not use `eval`,
 * so it runs under a content security policy that forbids it.
 */

import { Validator, type OutputUnit, type Schema } from '@cfworker/json-schema';
import type { RuntimeConditionsProfile } from '../profiles';
import { resolveExtensionChain } from './catalog';
import type { FieldError } from './generator';
import type { RuntimeConditionsExtensionDefinition } from './types';

/** Keywords whose error only says that something below them failed. */
const WRAPPERS = new Set(['$ref', 'properties', 'allOf', 'anyOf', 'oneOf', 'then', 'else', 'items', 'additionalProperties']);

/** `#/interface/operations/0` as `interface.operations[0]`. */
function toPath(location: string): string {
  return location
    .split('/')
    .slice(1)
    .map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((path, part) => {
      if (/^\d+$/.test(part)) return `${path}[${part}]`;
      return path ? `${path}.${part}` : part;
    }, '');
}

function relevant(units: OutputUnit[]): OutputUnit[] {
  // What did not match inside a failed `contains` is noise: any one item would have done.
  const contains = units.filter(unit => unit.keyword === 'contains').map(unit => `${unit.keywordLocation}/`);
  return units.filter(
    unit => !WRAPPERS.has(unit.keyword) && !contains.some(prefix => unit.keywordLocation.startsWith(prefix)),
  );
}

const MISSING = /required property "(.*)"/;

/**
 * Words the errors for one schema. Missing properties that are alternatives to each other
 * (`anyOf`/`oneOf` branches) become one message, so they do not read as all being required.
 */
function describe(units: OutputUnit[]): { location: string; message: string }[] {
  const alternatives = new Map<string, { location: string; lead: string; names: Set<string> }>();
  const out: { location: string; message: string }[] = [];
  for (const unit of units) {
    const name = unit.keyword === 'required' ? MISSING.exec(unit.error)?.[1] : undefined;
    const choice = /^(.*)\/(anyOf|oneOf)\/\d+\/required$/.exec(unit.keywordLocation);
    if (name && choice) {
      const key = `${choice[1]}/${choice[2]} ${unit.instanceLocation}`;
      const group = alternatives.get(key) ?? {
        location: unit.instanceLocation,
        lead: choice[2] === 'anyOf' ? 'at least one of' : 'exactly one of',
        names: new Set<string>(),
      };
      group.names.add(`"${name}"`);
      alternatives.set(key, group);
    } else {
      out.push({ location: unit.instanceLocation, message: name ? `is missing "${name}"` : unit.error });
    }
  }
  for (const { location, lead, names } of alternatives.values()) {
    const message = names.size > 1 ? `needs ${lead} ${[...names].join(', ')}` : `is missing ${[...names][0]}`;
    out.push({ location, message });
  }
  return out;
}

/**
 * Returns what is wrong with the Profile's Conditions according to their extensions, or an empty
 * list. `definitions` has to include every extension the Profile declares and their dependencies.
 */
export function validateAgainstExtensions(
  profile: RuntimeConditionsProfile,
  definitions: RuntimeConditionsExtensionDefinition[],
): FieldError[] {
  const active = new Map<string, RuntimeConditionsExtensionDefinition>();
  for (const id of profile.extensions) {
    const definition = definitions.find(item => item.metadata.id === id);
    if (!definition) return [{ path: 'extensions', message: `${id} was not loaded` }];
    for (const item of resolveExtensionChain(definition, definitions)) {
      active.set(item.metadata.id, item);
    }
  }
  const schemas = [...active.values()].flatMap(definition => definition.spec.schemas);

  const errors = new Map<string, FieldError>();
  profile.conditions.forEach((condition, index) => {
    for (const item of schemas) {
      if (item.appliesToKind && item.appliesToKind !== condition.kind) continue;
      if (item.appliesToInterfaceType && item.appliesToInterfaceType !== condition.interface.type) continue;
      const result = new Validator(item.schema as Schema, '2020-12', false).validate(condition);
      for (const { location, message } of describe(relevant(result.errors))) {
        const below = toPath(location);
        const path = below ? `conditions[${index}].${below}` : `conditions[${index}]`;
        errors.set(`${path} ${message}`, { path, message });
      }
    }
  });
  return [...errors.values()];
}
