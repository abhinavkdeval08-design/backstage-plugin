/**
 * Turns submitted form values into a Runtime Conditions Profile, and serializes it to YAML.
 * It is the inverse of `extractConditionForms`: the forms describe the fields, and this module
 * checks the values against them and builds the Profile.
 *
 * Values are checked against what the form descriptors carry (types, required, enums, const,
 * minimum/maximum/pattern, and the if/then rules). Keywords the descriptors do not carry, such
 * as minLength, minItems, format and `else`, are not enforced.
 *
 * Like the rest of `src/form`, it does not depend on Backstage or React, so a CLI or the
 * runtimeconditions.io playground can reuse it.
 */

import type { JSONSchema7Definition } from 'json-schema';
import { stringify } from 'yaml';
import type { Condition, RuntimeConditionsProfile } from '../profiles';
import type { ConditionalRule, ExtractedConditionForm, FormFieldDescriptor } from './types';

export const PROFILE_API_VERSION = 'runtimeconditions.io/v1alpha1';
export const PROFILE_KIND = 'RuntimeConditionsProfile';

/** Values keyed by field name; objects and arrays nest the same way the Profile does. */
export type FormValues = Record<string, unknown>;

/** One problem with a submitted value. `path` is where it is, e.g. `interface.operations[1].path`. */
export interface FieldError {
  path: string;
  message: string;
}

/** Thrown by `buildProfile` when values are invalid. `errors` lists every problem found. */
export class ProfileGenerationError extends Error {
  readonly errors: FieldError[];

  constructor(errors: FieldError[]) {
    super(errors.map(e => (e.path ? `${e.path} ${e.message}` : e.message)).join('; '));
    this.name = 'ProfileGenerationError';
    this.errors = errors;
    Object.setPrototypeOf(this, ProfileGenerationError.prototype);
  }
}

/** One Condition to put in the Profile. */
export interface ConditionInput {
  /** The form the values were entered into. */
  form: ExtractedConditionForm;
  /**
   * Values shaped like the Condition itself: fields of the `interface` go under `interface`,
   * other fields (e.g. `configuration`) sit at the top level.
   */
  values: FormValues;
  name?: string;
  optional?: boolean;
  /** Only needed when more than one extension defines the Condition's kind. */
  extension?: string;
}

export interface ProfileInput {
  workloadUri: string;
  workloadVersion?: string;
  /** Defaults to the last segment of the workload URI. */
  name?: string;
  conditions: ConditionInput[];
}

// ---------------------------------------------------------------------------------------------
// Field values
// ---------------------------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What a form leaves behind for a field nobody filled in. */
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) return Object.keys(value).length === 0;
  return false;
}

function matchesPattern(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern).test(value);
  } catch {
    // An invalid pattern is the extension's problem; do not reject the user's value for it.
    return true;
  }
}

function checkRange(field: FormFieldDescriptor, num: number, path: string, errors: FieldError[]) {
  if (field.minimum !== undefined && num < field.minimum) {
    errors.push({ path, message: `must be at least ${field.minimum}` });
  }
  if (field.maximum !== undefined && num > field.maximum) {
    errors.push({ path, message: `must be at most ${field.maximum}` });
  }
}

function convertNumber(
  field: FormFieldDescriptor,
  raw: unknown,
  path: string,
  errors: FieldError[],
): number | undefined {
  const integer = field.type === 'integer';
  const numeric = integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
  let num = NaN;
  if (typeof raw === 'number') num = raw;
  else if (typeof raw === 'string' && numeric.test(raw.trim())) num = Number(raw.trim());

  if (!Number.isFinite(num)) {
    errors.push({ path, message: `must be ${integer ? 'an integer' : 'a number'}` });
    return undefined;
  }
  if (integer && !Number.isInteger(num)) {
    errors.push({ path, message: 'must be an integer' });
    return undefined;
  }
  checkRange(field, num, path, errors);
  return num;
}

function convertVariants(
  field: FormFieldDescriptor,
  raw: unknown,
  path: string,
  errors: FieldError[],
): unknown {
  const variants = field.variants ?? [];
  let closest: FieldError[] | undefined;
  for (const variant of variants) {
    const variantErrors: FieldError[] = [];
    const value = convertField({ ...variant, required: false }, raw, path, variantErrors);
    if (variantErrors.length === 0) return value;
    if (!closest || variantErrors.length < closest.length) closest = variantErrors;
  }
  const hint = closest?.[0] ? ` (closest: ${closest[0].path} ${closest[0].message})` : '';
  errors.push({ path, message: `does not match any of the ${variants.length} allowed forms${hint}` });
  return undefined;
}

function convertObject(
  field: FormFieldDescriptor,
  raw: unknown,
  path: string,
  errors: FieldError[],
): unknown {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const out: Record<string, unknown> = {};
  const known = new Set<string>();
  for (const child of field.children ?? []) {
    known.add(child.name);
    const value = convertField(child, raw[child.name], `${path}.${child.name}`, errors);
    if (value !== undefined) out[child.name] = value;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (known.has(key)) continue;
    if (key === '__proto__') {
      errors.push({ path: `${path}.${key}`, message: 'is not an allowed key' });
      continue;
    }
    if (field.mapValueDescriptor) {
      // A map: any key is fine, every value follows the same shape.
      const entry = convertField(
        { ...field.mapValueDescriptor, required: false },
        value,
        `${path}.${key}`,
        errors,
      );
      if (entry !== undefined) out[key] = entry;
    } else if (field.children?.length) {
      errors.push({ path: `${path}.${key}`, message: 'is not defined by this extension' });
    } else {
      // A free-form object: nothing describes its content, so it passes through.
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 || field.required ? out : undefined;
}

function convertArray(
  field: FormFieldDescriptor,
  raw: unknown,
  path: string,
  errors: FieldError[],
): unknown {
  if (!Array.isArray(raw)) {
    errors.push({ path, message: 'must be a list' });
    return undefined;
  }
  const out: unknown[] = [];
  const errorsBefore = errors.length;
  raw.forEach((item, index) => {
    if (!field.itemDescriptor) {
      out.push(item);
      return;
    }
    // Blank rows (an empty form row, say) are dropped rather than reported.
    const value = convertField(field.itemDescriptor, item, `${path}[${index}]`, errors);
    if (value !== undefined) out.push(value);
  });
  if (out.length === 0) {
    // Skip the message when a row already reported its own error.
    if (field.required && errors.length === errorsBefore) errors.push({ path, message: 'is required' });
    return undefined;
  }
  return out;
}

/**
 * Checks one value against its field and returns what goes into the Profile, or `undefined` when
 * the field is left out. Problems are appended to `errors`; nothing is thrown.
 */
function convertField(
  field: FormFieldDescriptor,
  rawValue: unknown,
  path: string,
  errors: FieldError[],
): unknown {
  let raw = rawValue;
  if (isBlank(raw)) {
    // A required constant (e.g. a fixed `type`) needs no input.
    if (field.required && field.constValue !== undefined) return field.constValue;
    // A required object with no required children is satisfied by an empty object.
    if (field.required && field.type === 'object' && field.children?.length) {
      raw = {};
    } else {
      if (field.required) errors.push({ path, message: 'is required' });
      return undefined;
    }
  }

  // Recursive $ref stubs have no descriptors below them, so there is nothing to check.
  if (field.isRecursiveRef) return raw;

  if (field.constValue !== undefined) {
    if (!constMatches(raw, field.constValue)) {
      errors.push({ path, message: `must be ${JSON.stringify(field.constValue)}` });
      return undefined;
    }
    return field.constValue;
  }

  if (field.variants?.length) return convertVariants(field, raw, path, errors);

  switch (field.type) {
    case 'string': {
      if (typeof raw !== 'string') {
        errors.push({ path, message: 'must be a string' });
        return undefined;
      }
      if (field.pattern && !matchesPattern(field.pattern, raw)) {
        errors.push({ path, message: `must match the pattern ${field.pattern}` });
        return undefined;
      }
      return raw;
    }
    case 'integer':
    case 'number':
      return convertNumber(field, raw, path, errors);
    case 'boolean': {
      const text = typeof raw === 'string' ? raw.trim().toLowerCase() : raw;
      if (text === true || text === 'true') return true;
      if (text === false || text === 'false') return false;
      errors.push({ path, message: 'must be true or false' });
      return undefined;
    }
    case 'enum': {
      const value = typeof raw === 'string' ? raw : String(raw);
      const allowed = field.enumOptions?.map(option => option.value);
      if (allowed && !allowed.includes(value)) {
        errors.push({ path, message: `must be one of: ${allowed.join(', ')}` });
        return undefined;
      }
      return value;
    }
    case 'object':
      return convertObject(field, raw, path, errors);
    case 'array':
      return convertArray(field, raw, path, errors);
    default:
      return raw;
  }
}

// ---------------------------------------------------------------------------------------------
// Conditional rules (`if` / `then`)
// ---------------------------------------------------------------------------------------------

const ANNOTATION_KEYWORDS = new Set([
  '$comment',
  '$id',
  '$schema',
  'title',
  'description',
  'default',
  'examples',
  'readOnly',
  'writeOnly',
]);

/** Primitives match loosely (form inputs are strings); objects and arrays match structurally. */
function constMatches(raw: unknown, expected: unknown): boolean {
  if (typeof expected === 'object' && expected !== null) return deepEqual(raw, expected);
  return raw === expected || String(raw) === String(expected);
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function typeMatches(type: unknown, value: unknown): boolean {
  const types = Array.isArray(type) ? type : [type];
  return types.some(t => {
    switch (t) {
      case 'string':
        return typeof value === 'string';
      case 'number':
        return typeof value === 'number';
      case 'integer':
        return Number.isInteger(value);
      case 'boolean':
        return typeof value === 'boolean';
      case 'object':
        return isPlainObject(value);
      case 'array':
        return Array.isArray(value);
      case 'null':
        return value === null;
      default:
        return false;
    }
  });
}

/**
 * Whether `value` satisfies `schema`, for the JSON Schema keywords extensions use in `if`/`then`.
 * Returns `undefined` when a keyword is not supported, so an unsupported rule is skipped rather
 * than producing an error that may be wrong.
 */
function satisfies(schema: JSONSchema7Definition, value: unknown): boolean | undefined {
  if (typeof schema === 'boolean') return schema;
  let undecided = false;

  for (const [keyword, sub] of Object.entries(schema)) {
    if (ANNOTATION_KEYWORDS.has(keyword)) continue;
    let result: boolean | undefined;

    switch (keyword) {
      case 'const':
        result = deepEqual(value, sub);
        break;
      case 'enum':
        result = (sub as unknown[]).some(option => deepEqual(option, value));
        break;
      case 'type':
        result = typeMatches(sub, value);
        break;
      case 'required':
        result = !isPlainObject(value) || (sub as string[]).every(key => value[key] !== undefined);
        break;
      case 'properties': {
        const results = isPlainObject(value)
          ? Object.entries(sub as Record<string, JSONSchema7Definition>)
              .filter(([key]) => value[key] !== undefined)
              .map(([key, propSchema]) => satisfies(propSchema, value[key]))
          : [];
        result = results.includes(false) ? false : results.includes(undefined) ? undefined : true;
        break;
      }
      case 'not': {
        const inner = satisfies(sub as JSONSchema7Definition, value);
        result = inner === undefined ? undefined : !inner;
        break;
      }
      case 'allOf': {
        const results = (sub as JSONSchema7Definition[]).map(s => satisfies(s, value));
        result = results.includes(false) ? false : results.includes(undefined) ? undefined : true;
        break;
      }
      case 'anyOf': {
        const results = (sub as JSONSchema7Definition[]).map(s => satisfies(s, value));
        result = results.includes(true) ? true : results.includes(undefined) ? undefined : false;
        break;
      }
      case 'oneOf': {
        const results = (sub as JSONSchema7Definition[]).map(s => satisfies(s, value));
        result = results.includes(undefined) ? undefined : results.filter(Boolean).length === 1;
        break;
      }
      default:
        result = undefined;
    }

    if (result === false) return false;
    if (result === undefined) undecided = true;
  }
  return undecided ? undefined : true;
}

function joinPath(prefix: string, key: string): string {
  return prefix ? `${prefix}.${key}` : key;
}

/** Properties that `schema` requires and `value` lacks, as paths. */
function missingRequired(schema: JSONSchema7Definition, value: unknown, prefix: string): string[] {
  if (typeof schema === 'boolean' || !isPlainObject(value)) return [];
  const missing = (schema.required ?? [])
    .filter(key => value[key] === undefined)
    .map(key => joinPath(prefix, key));
  for (const [key, propSchema] of Object.entries(schema.properties ?? {})) {
    if (value[key] !== undefined) {
      missing.push(...missingRequired(propSchema, value[key], joinPath(prefix, key)));
    }
  }
  for (const sub of schema.allOf ?? []) {
    missing.push(...missingRequired(sub, value, prefix));
  }
  return missing;
}

/**
 * Applies the extension's `if`/`then` rules, e.g. "when `access` is `read_write`, `persistence`
 * is required". A rule only produces an error when it clearly applies and clearly fails.
 */
function checkConditionalRules(
  rules: ConditionalRule[],
  condition: Record<string, unknown>,
  errors: FieldError[],
): void {
  for (const rule of rules) {
    if (!rule.if || !rule.then) continue;
    const onInterface = rule.scope === 'interface';
    const target = onInterface ? condition.interface : condition;
    const prefix = onInterface ? 'interface' : '';

    if (satisfies(rule.if, target) !== true) continue;
    if (satisfies(rule.then, target) !== false) continue;

    const missing = missingRequired(rule.then, target, prefix);
    if (missing.length > 0) {
      for (const path of missing) {
        errors.push({ path, message: 'is required with the values given for other fields' });
      }
    } else {
      errors.push({
        path: prefix,
        message: rule.then.description ?? 'does not meet a requirement of the extension',
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Conditions and Profiles
// ---------------------------------------------------------------------------------------------

function convertCondition(input: ConditionInput): {
  interfaceValues: Record<string, unknown>;
  conditionValues: Record<string, unknown>;
  errors: FieldError[];
} {
  const { form, values } = input;
  const errors: FieldError[] = [];
  const submittedInterface = isPlainObject(values.interface) ? values.interface : {};

  const interfaceValues: Record<string, unknown> = { type: form.interfaceType };
  const conditionValues: Record<string, unknown> = {};
  const knownInterface = new Set(['type']);
  const knownCondition = new Set(['interface']);

  for (const field of form.fields) {
    if (field.location === 'interface') {
      knownInterface.add(field.name);
      const value = convertField(
        field,
        submittedInterface[field.name],
        `interface.${field.name}`,
        errors,
      );
      if (value !== undefined) interfaceValues[field.name] = value;
    } else {
      knownCondition.add(field.name);
      const value = convertField(field, values[field.name], field.name, errors);
      if (value !== undefined) conditionValues[field.name] = value;
    }
  }

  if (submittedInterface.type !== undefined && submittedInterface.type !== form.interfaceType) {
    errors.push({ path: 'interface.type', message: `must be "${form.interfaceType}"` });
  }
  for (const key of Object.keys(submittedInterface)) {
    if (!knownInterface.has(key)) {
      errors.push({ path: `interface.${key}`, message: 'is not defined by this extension' });
    }
  }
  for (const key of Object.keys(values)) {
    if (!knownCondition.has(key)) {
      errors.push({ path: key, message: 'is not defined by this extension' });
    }
  }

  checkConditionalRules(
    form.conditionalRules,
    { kind: form.kind, interface: interfaceValues, ...conditionValues },
    errors,
  );

  return { interfaceValues, conditionValues, errors };
}

/** The last segment of the workload URI, as a lowercase name. */
function deriveProfileName(workloadUri: string): string {
  const last = workloadUri
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split('/')
    .pop();
  const slug = (last ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'workload';
}

/**
 * Builds a Profile from the values entered into one or more forms. Throws a
 * `ProfileGenerationError` listing every problem if the values are not valid.
 *
 * `extensions` lists every extension that contributed to a form used, base first and without
 * duplicates. A Condition's `extension` is only set when the caller passes it.
 */
export function buildProfile(input: ProfileInput): RuntimeConditionsProfile {
  const errors: FieldError[] = [];

  const uri = input.workloadUri?.trim() ?? '';
  if (!uri) errors.push({ path: 'workload.uri', message: 'is required' });
  const version = input.workloadVersion?.trim();

  const extensions: string[] = [];
  const conditions: Condition[] = [];
  const names = new Set<string>();

  input.conditions.forEach((item, index) => {
    const at = (path: string) => (path ? `conditions[${index}].${path}` : `conditions[${index}]`);
    const { form } = item;
    const result = convertCondition(item);
    for (const error of result.errors) errors.push({ ...error, path: at(error.path) });

    const formExtensions = form.appliedExtensionIds ?? [form.extensionId];
    for (const id of formExtensions) {
      if (!extensions.includes(id)) extensions.push(id);
    }
    if (item.extension !== undefined && !formExtensions.includes(item.extension)) {
      errors.push({
        path: at('extension'),
        message: 'must be one of the extensions that define this Condition',
      });
    }

    const name = item.name?.trim();
    if (name) {
      if (names.has(name)) errors.push({ path: at('name'), message: 'must be unique in the profile' });
      names.add(name);
    }

    // Spec section 4: name, optional, kind, extension, interface, then extension-defined fields.
    conditions.push({
      ...(name ? { name } : {}),
      ...(typeof item.optional === 'boolean' ? { optional: item.optional } : {}),
      kind: form.kind,
      ...(item.extension ? { extension: item.extension } : {}),
      interface: result.interfaceValues as Condition['interface'],
      ...result.conditionValues,
    });
  });

  if (errors.length > 0) throw new ProfileGenerationError(errors);

  return {
    metadata: { name: input.name?.trim() || deriveProfileName(uri) },
    workload: { uri, ...(version ? { version } : {}) },
    extensions,
    conditions,
  };
}

/**
 * Serializes a Profile to YAML, with the top-level fields in the order the spec requires of
 * first-party tools (section 3.2).
 */
export function serializeProfileToYaml(profile: RuntimeConditionsProfile): string {
  return stringify(
    {
      apiVersion: PROFILE_API_VERSION,
      kind: PROFILE_KIND,
      metadata: profile.metadata,
      workload: profile.workload,
      extensions: profile.extensions,
      conditions: profile.conditions,
    },
    // YAML 1.1 mode quotes strings such as yes/no/on/off, which PyYAML and other 1.1
    // parsers would otherwise read as booleans.
    { indent: 2, lineWidth: 0, version: '1.1' },
  );
}

/** Builds a Profile and serializes it in one step. */
export function generateProfileYaml(input: ProfileInput): string {
  return serializeProfileToYaml(buildProfile(input));
}
