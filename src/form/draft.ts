/**
 * Rules for a Profile that is being put together from several forms. Like the rest of `src/form`,
 * nothing here depends on Backstage or React.
 */

import type { ExtractedConditionForm, RuntimeConditionsExtensionDefinition } from './types';
import type { FieldError } from './generator';
import { extensionKey } from '../loader/extensionCatalog';

/**
 * Stands in for input that cannot be turned into a value (broken YAML, a duplicate map key), so it
 * is reported instead of being dropped from the Profile without a word.
 */
export class InvalidInput {
  constructor(readonly message: string) {}
}

/** Every `InvalidInput` inside `value`, with the path where it sits. */
export function findInvalidInputs(value: unknown, path: string): FieldError[] {
  if (value instanceof InvalidInput) return [{ path, message: value.message }];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findInvalidInputs(item, `${path}[${index}]`));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => findInvalidInputs(item, `${path}.${key}`));
  }
  return [];
}

/**
 * Why extensions cannot be used in the same Profile, or `undefined` when they can. Vocabulary
 * other than a kind must resolve to exactly one definition (spec section 11), so a Profile cannot
 * mix two versions of one extension, or two extensions that define the same interface type for a
 * kind.
 */
export function findExtensionConflict(
  definitions: RuntimeConditionsExtensionDefinition[],
): string | undefined {
  const owners = new Map<string, string>();
  const releases = new Map<string, string>();
  for (const definition of definitions) {
    const { id } = definition.metadata;
    const key = extensionKey(id);
    if (key) {
      // The key without its version, on the same host.
      const extension = `${new URL(id).host}/${key.slice(0, key.lastIndexOf('/'))}`;
      const other = releases.get(extension);
      if (other && other !== id) {
        return `${other} and ${id} are two versions of one extension. A profile can use only one of them.`;
      }
      releases.set(extension, id);
    }
    for (const type of definition.spec.interfaceTypes ?? []) {
      const key = `${type.targetKind} · ${type.name}`;
      const owner = owners.get(key);
      if (owner && owner !== id) {
        return `"${key}" is defined by both ${owner} and ${id}. A profile can use only one of them.`;
      }
      owners.set(key, id);
    }
  }
  return undefined;
}

const PROFILE_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;

/** A Profile is applied to a cluster as is, so its name has to be a Kubernetes object name. */
export function checkProfileName(name: string): FieldError | undefined {
  const trimmed = name.trim();
  // A blank name is derived from the workload URI.
  if (!trimmed || (trimmed.length <= 253 && PROFILE_NAME.test(trimmed))) return undefined;
  return {
    path: 'metadata.name',
    message: "may only use lowercase letters, digits, '-' and '.', and must start and end with a letter or digit",
  };
}

/**
 * The value for a Condition's `extension`: set only when more than one of the Profile's
 * extensions defines the kind (spec section 11).
 */
export function disambiguatingExtension(
  form: ExtractedConditionForm,
  definitions: RuntimeConditionsExtensionDefinition[],
): string | undefined {
  const defining = new Set(
    definitions
      .filter(definition => definition.spec.kinds?.some(kind => kind.name === form.kind))
      .map(definition => definition.metadata.id),
  );
  if (defining.size < 2) return undefined;
  const applied = form.appliedExtensionIds ?? [form.extensionId];
  return applied.find(id => defining.has(id));
}
