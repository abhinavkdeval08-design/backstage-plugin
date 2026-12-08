import type { JSONSchema7, JSONSchema7Definition, JSONSchema7TypeName } from 'json-schema';
import {
  ConditionalRule,
  ExtensionConditionField,
  ExtensionDependency,
  ExtensionFieldValue,
  ExtensionInterfaceField,
  ExtensionInterfaceType,
  ExtensionKind,
  ExtensionSchemaItem,
  ExtractedConditionForm,
  FormEnumOption,
  FormFieldDescriptor,
  FormFieldType,
  RuntimeConditionsExtensionDefinition,
} from './types';

interface ExtractionContext {
  targetKind: string;
  targetType: string;
  fieldValues: ExtensionFieldValue[];
  rootSchema: JSONSchema7;
}

/**
 * Narrows a JSONSchema7Definition (which may be a boolean schema) to an object schema.
 */
function isSchemaObject(
  def: JSONSchema7Definition | undefined,
): def is JSONSchema7 {
  return Boolean(def && typeof def === 'object');
}

/**
 * Normalizes a dependency entry (a bare extension ID or `{ id, version? }`) into its ID.
 * Note: `version` is currently ignored; dependencies are matched by `id` only.
 */
function normalizeDependencyId(dep: ExtensionDependency): string {
  return typeof dep === 'string' ? dep : dep.id;
}

/**
 * Returns the IDs of the extensions that an extension declares in `spec.dependencies`.
 */
export function getExtensionDependencyIds(
  ext: RuntimeConditionsExtensionDefinition,
): string[] {
  return (ext.spec.dependencies ?? []).map(normalizeDependencyId);
}

/**
 * Returns property names as field labels as-is, preserving raw field
 * names for developer familiarity.
 */
export function formatFieldLabel(propName: string): string {
  return propName || '';
}

/**
 * Validates and parses a raw extension object into a type-safe definition.
 * Additive extensions (such as `env-configuration`) may omit `spec.kinds` and
 * `spec.interfaceTypes` when they declare a non-empty `spec.dependencies`.
 */
export function parseExtensionDefinition(
  raw: unknown,
): RuntimeConditionsExtensionDefinition {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Extension definition must be a valid non-null object');
  }

  const def = raw as Partial<RuntimeConditionsExtensionDefinition>;

  if (def.kind !== 'RuntimeConditionsExtensionDefinition') {
    throw new Error(
      `Invalid extension kind: expected "RuntimeConditionsExtensionDefinition", got "${def.kind}"`,
    );
  }

  if (!def.metadata?.id) {
    throw new Error('Extension definition missing metadata.id');
  }

  if (def.spec?.dependencies !== undefined) {
    if (!Array.isArray(def.spec.dependencies)) {
      throw new Error('Extension definition spec.dependencies must be an array');
    }
    for (const dep of def.spec.dependencies) {
      const depId = typeof dep === 'string' ? dep : dep?.id;
      if (!depId || typeof depId !== 'string') {
        throw new Error(
          'Extension definition dependency entry must be a non-empty string or { id }',
        );
      }
    }
  }

  const hasDependencies = Boolean(def.spec?.dependencies?.length);

  if (def.spec?.kinds !== undefined) {
    if (!Array.isArray(def.spec.kinds)) {
      throw new Error('Extension definition spec.kinds must be an array');
    }
  } else if (!hasDependencies) {
    throw new Error('Extension definition missing spec.kinds array');
  }

  if (def.spec?.interfaceTypes !== undefined) {
    if (!Array.isArray(def.spec.interfaceTypes)) {
      throw new Error('Extension definition spec.interfaceTypes must be an array');
    }
  } else if (!hasDependencies) {
    throw new Error('Extension definition missing spec.interfaceTypes array');
  }

  if (!def.spec?.schemas || !Array.isArray(def.spec.schemas)) {
    throw new Error('Extension definition missing spec.schemas array');
  }

  return def as RuntimeConditionsExtensionDefinition;
}

/**
 * Resolves an extension and its transitive `spec.dependencies` into topological
 * base-first order (`[...dependencies, ext]`). Dependencies are looked up in `registry`.
 * Throws on a missing dependency or a circular dependency.
 */
export function resolveExtensionChain(
  ext: RuntimeConditionsExtensionDefinition,
  registry: RuntimeConditionsExtensionDefinition[] = [],
): RuntimeConditionsExtensionDefinition[] {
  const byId = new Map<string, RuntimeConditionsExtensionDefinition>();
  for (const candidate of registry) {
    byId.set(candidate.metadata.id, candidate);
  }
  byId.set(ext.metadata.id, ext);

  const ordered: RuntimeConditionsExtensionDefinition[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  // Depth-first post-order: a node is emitted only after all of its dependencies.
  // `visiting` is the current DFS path (cycle detection); `visited` is fully-emitted nodes.
  function visit(current: RuntimeConditionsExtensionDefinition, trail: string[]): void {
    const id = current.metadata.id;
    if (visited.has(id)) {
      return;
    }
    if (visiting.has(id)) {
      throw new Error(`Circular extension dependency detected: ${[...trail, id].join(' -> ')}`);
    }

    visiting.add(id);
    for (const depId of getExtensionDependencyIds(current)) {
      const dep = byId.get(depId);
      if (!dep) {
        throw new Error(`Missing dependency "${depId}" required by "${id}"`);
      }
      visit(dep, [...trail, id]);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(current);
  }

  visit(ext, []);
  return ordered;
}

/**
 * Collects statically required field names (unconditionally required across all inputs).
 * Excludes conditional (if/then) requirements to prevent false rejections.
 */
function collectStaticRequiredFields(
  schema: JSONSchema7,
): Set<string> {
  const reqs = new Set<string>();
  if (Array.isArray(schema.required)) {
    schema.required.forEach(r => reqs.add(r));
  }
  return reqs;
}

/**
 * Extracts conditional rules (if/then blocks) from root schema and allOf blocks.
 */
function extractConditionalRules(schema: JSONSchema7): ConditionalRule[] {
  const rules: ConditionalRule[] = [];

  // Rules on the root schema are written against the whole Condition.
  if (isSchemaObject(schema.if) && isSchemaObject(schema.then)) {
    rules.push({ scope: 'condition', if: schema.if, then: schema.then });
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      if (isSchemaObject(sub) && isSchemaObject(sub.if) && isSchemaObject(sub.then)) {
        rules.push({ scope: 'condition', if: sub.if, then: sub.then });
      }
    }
  }

  // Rules inside the `interface` schema are written against the `interface` object only.
  const iface = schema.properties?.interface;
  if (isSchemaObject(iface)) {
    if (isSchemaObject(iface.if) && isSchemaObject(iface.then)) {
      rules.push({ scope: 'interface', if: iface.if, then: iface.then });
    }
    if (Array.isArray(iface.allOf)) {
      for (const sub of iface.allOf) {
        if (isSchemaObject(sub) && isSchemaObject(sub.if) && isSchemaObject(sub.then)) {
          rules.push({ scope: 'interface', if: sub.if, then: sub.then });
        }
      }
    }
  }

  return rules;
}

/**
 * Resolves a local JSON Pointer (#/$defs/... or #/definitions/...) within the root schema.
 */
function lookupLocalRef(
  ref: string,
  rootSchema: JSONSchema7,
): JSONSchema7 | undefined {
  if (!ref.startsWith('#/')) {
    return undefined;
  }

  const segments = ref
    .slice(2)
    .split('/')
    .map(seg => seg.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current: unknown = rootSchema;
  for (const segment of segments) {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }

  return current && typeof current === 'object'
    ? (current as JSONSchema7)
    : undefined;
}

/**
 * Follows chained local `$ref` pointers while guarding against ancestor cycles.
 * Clones `activeRefs` per traversal branch so sibling properties reusing the same
 * definition do not falsely trip recursion detection, and merges sibling keywords
 * over the resolved target (e.g. a field-level `description` alongside `$ref`).
 */
function resolveSchema(
  rawSchema: JSONSchema7,
  rootSchema: JSONSchema7,
  activeRefs: Set<string>,
): { schema: JSONSchema7; refs: Set<string>; isRecursiveRef: boolean; recursiveRef?: string } {
  let current = rawSchema;
  const refs = new Set(activeRefs);

  while (current.$ref) {
    const ref = current.$ref;
    if (refs.has(ref)) {
      const target = lookupLocalRef(ref, rootSchema);
      return {
        schema: target ? { ...target, ...current } : current,
        refs,
        isRecursiveRef: true,
        recursiveRef: ref,
      };
    }

    const target = lookupLocalRef(ref, rootSchema);
    if (!target) {
      return { schema: current, refs, isRecursiveRef: false };
    }

    refs.add(ref);
    const { $ref: _ignoredRef, ...siblings } = current;
    current = { ...target, ...siblings };
  }

  return { schema: current, refs, isRecursiveRef: false };
}

function inferFieldType(schema: JSONSchema7): FormFieldType {
  if (Array.isArray(schema.enum)) {
    return 'enum';
  }

  // Nullable type arrays (e.g. `['null', 'integer']`) resolve to the first concrete type.
  if (Array.isArray(schema.type)) {
    const first = schema.type.find(t => t !== 'null');
    if (first) {
      return first as FormFieldType;
    }
  } else if (schema.type) {
    return schema.type as FormFieldType;
  }

  if ('const' in schema) {
    if (typeof schema.const === 'number') {
      return Number.isInteger(schema.const) ? 'integer' : 'number';
    }
    if (typeof schema.const === 'boolean') {
      return 'boolean';
    }
    if (Array.isArray(schema.const)) {
      return 'array';
    }
    if (schema.const && typeof schema.const === 'object') {
      return 'object';
    }
    return 'string';
  }

  if (schema.properties && typeof schema.properties === 'object') {
    return 'object';
  }

  if (schema.items && !Array.isArray(schema.items)) {
    return 'array';
  }

  // If every branch of a oneOf/anyOf shares the same underlying type (e.g. every branch is 'string'),
  // surface that common type on the parent descriptor instead of falling through.
  const unionBranches = schema.oneOf ?? schema.anyOf;
  if (Array.isArray(unionBranches)) {
    const branchTypes = new Set(
      unionBranches
        .map(b => {
          if (!isSchemaObject(b)) {
            return undefined;
          }
          if (Array.isArray(b.type)) {
            return b.type.find(t => t !== 'null');
          }
          return b.type ?? (b.properties ? 'object' : undefined);
        })
        .filter((t): t is JSONSchema7TypeName => Boolean(t)),
    );
    if (branchTypes.size === 1) {
      return Array.from(branchTypes)[0] as FormFieldType;
    }
  }

  return 'string';
}

// Distinguish selectable input shapes from pure validation constraints (e.g. `{ required: [...] }`)
// so constraint-only oneOf/anyOf entries are not rendered as form variants.
function hasValueShape(branch: JSONSchema7Definition): branch is JSONSchema7 {
  if (!isSchemaObject(branch)) {
    return false;
  }
  return Boolean(
    branch.$ref ||
      branch.type ||
      branch.properties ||
      branch.items ||
      branch.enum ||
      'const' in branch,
  );
}

function buildEnumOptions(
  schemaProp: JSONSchema7,
  ctx: ExtractionContext,
  path: string,
  name: string,
): FormEnumOption[] | undefined {
  if (!Array.isArray(schemaProp.enum)) {
    return undefined;
  }

  // Collect `valueDescriptions` for this enum from the `fieldValues` entries of the resolved
  // extension chain (`ctx.fieldValues` is ordered base -> additive). An entry only counts when it
  // targets the same (kind, interfaceType) as the form being built and documents some values.
  // `Object.assign` means a later entry overwrites an earlier one for the same enum value, so
  // additive extensions can override or enrich what a base extension documented.
  const isTopLevel = path === `interface.${name}` || path === name;
  const entriesForTarget = ctx.fieldValues.filter(
    fv =>
      fv.targetKind === ctx.targetKind && fv.targetType === ctx.targetType && fv.valueDescriptions,
  );
  const mergedDescriptions: Record<string, string> = {};

  // Pass 1 (legacy): for a top-level property, also accept entries that use the bare property
  // name as `field` (e.g. `field: "method"` instead of `field: "interface.method"`). This keeps
  // the original flat lookup working. Nested leaves skip this pass so they never inherit the
  // description of a top-level property that happens to share their name.
  if (isTopLevel) {
    for (const fv of entriesForTarget) {
      if (fv.field === name) {
        Object.assign(mergedDescriptions, fv.valueDescriptions);
      }
    }
  }

  // Pass 2 (canonical): entries whose `field` is this field's exact dotted path (e.g.
  // `interface.method` or `configuration.env[].property`). It runs after pass 1, so an
  // exact-path entry wins over a bare-name entry when both document the same value.
  for (const fv of entriesForTarget) {
    if (fv.field === path) {
      Object.assign(mergedDescriptions, fv.valueDescriptions);
    }
  }

  return schemaProp.enum.map(val => {
    const strVal = String(val);
    return {
      value: strVal,
      label: strVal.charAt(0).toUpperCase() + strVal.slice(1),
      description: mergedDescriptions[strVal],
    };
  });
}

/** Placeholder description used when a schema and the extension docs provide none. */
function fallbackDescription(name: string, location: 'interface' | 'condition'): string {
  return location === 'interface' ? `Specifies ${name}` : `Condition property ${name}`;
}

function extractFieldDescriptor(
  name: string,
  path: string,
  location: 'interface' | 'condition',
  rawSchema: JSONSchema7,
  required: boolean,
  ctx: ExtractionContext,
  activeRefs: Set<string>,
  overrideDescription?: string,
  // Canonical data path used for children and fieldValues lookups. Differs from `path`
  // only for union variants, whose display path carries a unique `#idx` suffix.
  pathBase: string = path,
): FormFieldDescriptor {
  const { schema: pSchema, refs, isRecursiveRef, recursiveRef } = resolveSchema(
    rawSchema,
    ctx.rootSchema,
    activeRefs,
  );

  const description =
    overrideDescription ||
    pSchema.description ||
    rawSchema.description ||
    fallbackDescription(name, location);

  if (isRecursiveRef) {
    return {
      name,
      path,
      location,
      label: formatFieldLabel(name),
      description,
      type: inferFieldType(pSchema),
      required,
      isRecursiveRef: true,
      recursiveRef,
    };
  }

  const fieldType = inferFieldType(pSchema);
  const descriptor: FormFieldDescriptor = {
    name,
    path,
    location,
    label: formatFieldLabel(name),
    description,
    type: fieldType,
    required,
    minimum: pSchema.minimum,
    maximum: pSchema.maximum,
    pattern: typeof pSchema.pattern === 'string' ? pSchema.pattern : undefined,
    enumOptions: buildEnumOptions(pSchema, ctx, pathBase, name),
  };

  if ('const' in pSchema) {
    descriptor.constValue = pSchema.const;
  }

  if (fieldType === 'object' && pSchema.properties) {
    const childRequired = new Set(pSchema.required ?? []);
    const children = Object.entries(pSchema.properties)
      .filter((entry): entry is [string, JSONSchema7] => isSchemaObject(entry[1]))
      .map(([childName, childProp]) =>
        extractFieldDescriptor(
          childName,
          `${pathBase}.${childName}`,
          location,
          childProp,
          childRequired.has(childName),
          ctx,
          refs,
        ),
      );
    if (children.length > 0) {
      descriptor.children = children;
    }
  } else if (fieldType === 'array' && !Array.isArray(pSchema.items) && isSchemaObject(pSchema.items)) {
    descriptor.itemDescriptor = extractFieldDescriptor(
      `${name}[]`,
      `${pathBase}[]`,
      location,
      pSchema.items,
      false,
      ctx,
      refs,
    );
  }

  if (fieldType === 'object' && isSchemaObject(pSchema.additionalProperties)) {
    descriptor.mapValueDescriptor = extractFieldDescriptor(
      `${name}{}`,
      `${pathBase}{}`,
      location,
      pSchema.additionalProperties,
      false,
      ctx,
      refs,
    );
  }

  // Only extract oneOf/anyOf as separate form variants when the node does not already
  // define concrete object properties, array items, or map values; otherwise the union
  // usually encodes validation constraints (e.g., required-field combos) rather than distinct inputs.
  const unionBranches = pSchema.oneOf ?? pSchema.anyOf;
  if (
    Array.isArray(unionBranches) &&
    !descriptor.children &&
    !descriptor.itemDescriptor &&
    !descriptor.mapValueDescriptor
  ) {
    const shapedBranches = unionBranches.filter(hasValueShape);
    if (shapedBranches.length > 0) {
      descriptor.variants = shapedBranches.map((branch, idx) =>
        extractFieldDescriptor(
          `${name}#${idx}`,
          `${path}#${idx}`,
          location,
          branch,
          false,
          ctx,
          refs,
          undefined,
          pathBase,
        ),
      );
    }
  }

  return descriptor;
}

/**
 * True when `desc` is missing or is the auto-generated placeholder, i.e. a real description
 * from another schema in the chain is allowed to replace it.
 */
function isFallbackDescription(desc: string | undefined, name: string): boolean {
  return (
    !desc ||
    desc === fallbackDescription(name, 'interface') ||
    desc === fallbackDescription(name, 'condition')
  );
}

/**
 * Merges `incomingList` into `baseList`. Fields are matched by name and location; matches are
 * merged with `mergeFieldDescriptors`, and unmatched incoming fields are appended.
 */
function mergeFieldList(
  baseList: FormFieldDescriptor[],
  incomingList: FormFieldDescriptor[],
): FormFieldDescriptor[] {
  const result = [...baseList];
  for (const incoming of incomingList) {
    const idx = result.findIndex(
      existing => existing.name === incoming.name && existing.location === incoming.location,
    );
    if (idx === -1) {
      result.push(incoming);
    } else {
      result[idx] = mergeFieldDescriptors(result[idx], incoming);
    }
  }
  return result;
}

/**
 * Merges enum options, keeping the incoming (possibly narrowed) value list but falling back to
 * the base option's description when the incoming option has none.
 */
function mergeEnumOptions(
  baseOpts?: FormEnumOption[],
  incomingOpts?: FormEnumOption[],
): FormEnumOption[] | undefined {
  if (!incomingOpts) {
    return baseOpts;
  }
  if (!baseOpts) {
    return incomingOpts;
  }
  const baseDescMap = new Map<string, string>();
  for (const opt of baseOpts) {
    if (opt.description !== undefined) {
      baseDescMap.set(opt.value, opt.description);
    }
  }
  return incomingOpts.map(opt => ({
    ...opt,
    description: opt.description ?? baseDescMap.get(opt.value),
  }));
}

/**
 * Merges a refining descriptor (`incoming`, e.g. from a scoped additive schema) into an
 * existing descriptor (`base`, e.g. from a base schema or shared shape schema) without losing
 * structural constraints such as `oneOf` variants, regex patterns, or enum option descriptions.
 * Base wins for `description`, `required`, `type` and structure; `incoming` wins for `constValue`,
 * `minimum`, `maximum` and `pattern` (it refines them), and for the enum value list.
 */
function mergeFieldDescriptors(
  base: FormFieldDescriptor,
  incoming: FormFieldDescriptor,
): FormFieldDescriptor {
  const merged: FormFieldDescriptor = {
    ...base,
    description: isFallbackDescription(base.description, base.name)
      ? incoming.description ?? base.description
      : base.description,
    required: base.required || incoming.required,
    // Keep the base type, except when the incoming schema narrows a plain string to an enum, or
    // the base was a bare string-typed union that incoming resolves to a concrete object.
    type:
      (incoming.type === 'enum' && base.type === 'string') ||
      (base.variants && base.type === 'string' && incoming.type === 'object')
        ? incoming.type
        : base.type,
    constValue: incoming.constValue !== undefined ? incoming.constValue : base.constValue,
    minimum: incoming.minimum ?? base.minimum,
    maximum: incoming.maximum ?? base.maximum,
    pattern: incoming.pattern ?? base.pattern,
    enumOptions: mergeEnumOptions(base.enumOptions, incoming.enumOptions),
  };

  if (base.itemDescriptor && incoming.itemDescriptor) {
    merged.itemDescriptor = mergeFieldDescriptors(base.itemDescriptor, incoming.itemDescriptor);
  } else {
    merged.itemDescriptor = base.itemDescriptor ?? incoming.itemDescriptor;
  }

  if (base.mapValueDescriptor && incoming.mapValueDescriptor) {
    merged.mapValueDescriptor = mergeFieldDescriptors(
      base.mapValueDescriptor,
      incoming.mapValueDescriptor,
    );
  } else {
    merged.mapValueDescriptor = base.mapValueDescriptor ?? incoming.mapValueDescriptor;
  }

  if (base.children && incoming.children) {
    merged.children = mergeFieldList(base.children, incoming.children);
  } else {
    merged.children = base.children ?? incoming.children;
  }

  // Variants (oneOf/anyOf) vs. children (properties) can arrive from different schemas, e.g. a
  // shared shape schema defines `configuration` as `env` OR `alternatives`, while a scoped schema
  // refines the same child paths under plain `properties` (narrowing `property` to an enum).
  // Branch 1/2: one side has variants and the other has children, so push the refinements into
  // each variant's children (matched by child name) rather than keeping both shapes.
  // Branch 3: both sides have variants; they are paired by index, which assumes both schemas
  // list their branches in the same order.
  // Branch 4: only one side has variants (or neither), so keep whatever exists.
  if (base.variants && !incoming.variants && incoming.children) {
    merged.children = undefined;
    merged.variants = base.variants.map(variant => {
      if (!variant.children) {
        return variant;
      }
      const refinedChildren = variant.children.map(vChild => {
        const match = incoming.children!.find(ic => ic.name === vChild.name);
        return match ? mergeFieldDescriptors(vChild, match) : vChild;
      });
      return { ...variant, children: refinedChildren };
    });
  } else if (!base.variants && incoming.variants && base.children) {
    merged.children = undefined;
    merged.variants = incoming.variants.map(variant => {
      if (!variant.children) {
        return variant;
      }
      const refinedChildren = variant.children.map(vChild => {
        const match = base.children!.find(bc => bc.name === vChild.name);
        return match ? mergeFieldDescriptors(match, vChild) : vChild;
      });
      return { ...variant, children: refinedChildren };
    });
  } else if (base.variants && incoming.variants) {
    const mergedVariants = base.variants.map((bv, idx) =>
      incoming.variants![idx] ? mergeFieldDescriptors(bv, incoming.variants![idx]) : bv,
    );
    // Keep any extra incoming variants instead of silently dropping them.
    merged.variants = [...mergedVariants, ...incoming.variants.slice(base.variants.length)];
  } else {
    merged.variants = base.variants ?? incoming.variants;
  }

  return merged;
}

/**
 * A `conditionFields` entry applies to a target when each of its `appliesToKinds` /
 * `appliesToInterfaceTypes` lists is either omitted (applies to everything) or contains the target.
 */
function conditionFieldApplies(
  cf: ExtensionConditionField,
  targetKind: string,
  targetType: string,
): boolean {
  const kindMatches = !cf.appliesToKinds || cf.appliesToKinds.includes(targetKind);
  const typeMatches =
    !cf.appliesToInterfaceTypes || cf.appliesToInterfaceTypes.includes(targetType);
  return kindMatches && typeMatches;
}

/**
 * Extracts the interface-level and condition-level fields contributed by one schema for one
 * `(targetKind, targetType)`. `conditionFields`, `interfaceFields` and `fieldValues` come from the
 * whole resolved extension chain. `unscoped` schemas (no `appliesToKind`) are shared shapes, so
 * their condition-level properties are only injected where the owning extension's
 * `conditionFields` say the property applies.
 */
function extractFieldsForSchemaItem(
  schemaItem: ExtensionSchemaItem,
  targetKind: string,
  targetType: string,
  interfaceFields: ExtensionInterfaceField[],
  conditionFields: ExtensionConditionField[],
  fieldValues: ExtensionFieldValue[],
  ownerConditionFields?: ExtensionConditionField[],
  unscoped?: boolean,
): { fields: FormFieldDescriptor[]; conditionalRules: ConditionalRule[] } {
  const fields: FormFieldDescriptor[] = [];
  const schemaObj = schemaItem.schema ?? {};
  const conditionalRules = extractConditionalRules(schemaObj);
  const ctx: ExtractionContext = {
    targetKind,
    targetType,
    fieldValues,
    rootSchema: schemaObj,
  };

  // 1. Extract Interface fields (resolve `interface` itself in case it uses `$ref`,
  // which is required to uncover its nested `properties` and `required` list).
  const rawIfaceSchema = schemaObj.properties?.interface;
  const resolvedIface = isSchemaObject(rawIfaceSchema)
    ? resolveSchema(rawIfaceSchema, schemaObj, new Set())
    : undefined;
  const ifaceSchema = resolvedIface?.schema;
  const ifaceProps = ifaceSchema?.properties ?? {};
  const ifaceRequiredSet = new Set(ifaceSchema?.required ?? []);

  // Later (additive) entries take precedence over earlier base entries.
  const interfaceFieldsLatestFirst = [...interfaceFields].reverse();

  for (const [propName, propVal] of Object.entries(ifaceProps)) {
    if (!isSchemaObject(propVal) || 'const' in propVal) {
      continue;
    }

    const fieldDoc = interfaceFieldsLatestFirst.find(
      f =>
        f.targetKind === targetKind &&
        f.targetType === targetType &&
        f.name === propName,
    );

    fields.push(
      extractFieldDescriptor(
        propName,
        `interface.${propName}`,
        'interface',
        propVal,
        ifaceRequiredSet.has(propName),
        ctx,
        resolvedIface?.refs ?? new Set(),
        fieldDoc?.description,
      ),
    );
  }

  // 2. Extract Condition-level fields (e.g. env, configuration)
  const rootProps = schemaObj.properties ?? {};
  const conditionRequiredSet = collectStaticRequiredFields(schemaObj);

  for (const [propName, propVal] of Object.entries(rootProps)) {
    if (['kind', 'interface', 'name', 'optional'].includes(propName) || !isSchemaObject(propVal)) {
      continue;
    }

    // For unscoped shared schemas (e.g. `env-configuration`'s `configuration-shape`),
    // only inject a condition-level property into scopes where the owning extension's
    // `conditionFields` apply (or all scopes when the property is not restricted there).
    if (unscoped && ownerConditionFields) {
      const ownerEntriesForProp = ownerConditionFields.filter(cf => cf.name === propName);
      if (
        ownerEntriesForProp.length > 0 &&
        !ownerEntriesForProp.some(cf => conditionFieldApplies(cf, targetKind, targetType))
      ) {
        continue;
      }
    }

    // Look up documentation across the resolved extension chain, preferring more specific
    // scope matches and later (additive) extension entries over earlier base entries.
    let condDoc: ExtensionConditionField | undefined;
    let bestScore = -1;
    for (const cf of conditionFields) {
      if (cf.name !== propName || !conditionFieldApplies(cf, targetKind, targetType)) {
        continue;
      }
      const score = (cf.appliesToKinds ? 1 : 0) + (cf.appliesToInterfaceTypes ? 1 : 0);
      if (score >= bestScore) {
        bestScore = score;
        condDoc = cf;
      }
    }

    fields.push(
      extractFieldDescriptor(
        propName,
        propName,
        'condition',
        propVal,
        conditionRequiredSet.has(propName),
        ctx,
        new Set(),
        condDoc?.description,
      ),
    );
  }

  return { fields, conditionalRules };
}

/**
 * Extracts form field descriptors from a single extension definition or an array of
 * extensions (resolving `spec.dependencies` chains such as `env-configuration` extending
 * `common-integrations` and merging additive condition fields and schema constraints).
 */
export function extractConditionForms(
  input: RuntimeConditionsExtensionDefinition | RuntimeConditionsExtensionDefinition[],
  registry: RuntimeConditionsExtensionDefinition[] = [],
): ExtractedConditionForm[] {
  const inputList = Array.isArray(input) ? input : [input];
  const combinedRegistryMap = new Map<string, RuntimeConditionsExtensionDefinition>();
  for (const ext of [...registry, ...inputList]) {
    combinedRegistryMap.set(ext.metadata.id, ext);
  }
  const combinedRegistry = Array.from(combinedRegistryMap.values());

  // Resolve dependencies topologically across all requested extensions.
  const activeExtensions: RuntimeConditionsExtensionDefinition[] = [];
  const seenExtIds = new Set<string>();
  for (const ext of inputList) {
    const chain = resolveExtensionChain(ext, combinedRegistry);
    for (const item of chain) {
      if (!seenExtIds.has(item.metadata.id)) {
        seenExtIds.add(item.metadata.id);
        activeExtensions.push(item);
      }
    }
  }

  // Merge vocabulary across resolved extensions (base -> additive).
  const kindMap = new Map<string, ExtensionKind>();
  const interfaceTypeList: ExtensionInterfaceType[] = [];
  const ifaceTypeSeen = new Set<string>();
  const allInterfaceFields: ExtensionInterfaceField[] = [];
  const allConditionFields: ExtensionConditionField[] = [];
  const allFieldValues: ExtensionFieldValue[] = [];

  for (const ext of activeExtensions) {
    for (const k of ext.spec.kinds ?? []) {
      if (!kindMap.has(k.name)) {
        kindMap.set(k.name, k);
      }
    }
    for (const it of ext.spec.interfaceTypes ?? []) {
      const key = `${it.targetKind}::${it.name}`;
      if (!ifaceTypeSeen.has(key)) {
        ifaceTypeSeen.add(key);
        interfaceTypeList.push(it);
      }
    }
    if (ext.spec.interfaceFields) {
      allInterfaceFields.push(...ext.spec.interfaceFields);
    }
    if (ext.spec.conditionFields) {
      allConditionFields.push(...ext.spec.conditionFields);
    }
    if (ext.spec.fieldValues) {
      allFieldValues.push(...ext.spec.fieldValues);
    }
  }

  // Determine target (kind, interfaceType) pairs from scoped schemas in topological order.
  const targetPairs: Array<{
    kind: string;
    interfaceType: string;
    ownerExt: RuntimeConditionsExtensionDefinition;
  }> = [];
  const pairSeen = new Set<string>();

  for (const ext of activeExtensions) {
    for (const schemaItem of ext.spec.schemas) {
      if (!schemaItem.appliesToKind) {
        continue;
      }
      if (schemaItem.appliesToInterfaceType) {
        const key = `${schemaItem.appliesToKind}::${schemaItem.appliesToInterfaceType}`;
        if (!pairSeen.has(key)) {
          pairSeen.add(key);
          targetPairs.push({
            kind: schemaItem.appliesToKind,
            interfaceType: schemaItem.appliesToInterfaceType,
            ownerExt: ext,
          });
        }
      } else {
        for (const it of interfaceTypeList) {
          if (it.targetKind === schemaItem.appliesToKind) {
            const key = `${it.targetKind}::${it.name}`;
            if (!pairSeen.has(key)) {
              pairSeen.add(key);
              targetPairs.push({
                kind: it.targetKind,
                interfaceType: it.name,
                ownerExt: ext,
              });
            }
          }
        }
      }
    }
  }

  const result: ExtractedConditionForm[] = [];

  for (const { kind, interfaceType, ownerExt } of targetPairs) {
    const kindObj = kindMap.get(kind);
    const ifaceTypeObj = interfaceTypeList.find(
      i => i.name === interfaceType && i.targetKind === kind,
    );

    let mergedFields: FormFieldDescriptor[] = [];
    const mergedRules: ConditionalRule[] = [];
    const schemaIds: string[] = [];
    const matchedSchemaIds: string[] = [];
    const appliedExtensionIds: string[] = [];
    const appliedExtSeen = new Set<string>();

    for (const ext of activeExtensions) {
      for (const schemaItem of ext.spec.schemas) {
        const isExactScoped =
          schemaItem.appliesToKind === kind &&
          schemaItem.appliesToInterfaceType === interfaceType;
        const isKindScoped =
          schemaItem.appliesToKind === kind && !schemaItem.appliesToInterfaceType;
        const isUnscoped =
          !schemaItem.appliesToKind && !schemaItem.appliesToInterfaceType;

        if (!isExactScoped && !isKindScoped && !isUnscoped) {
          continue;
        }

        matchedSchemaIds.push(schemaItem.id);

        const { fields, conditionalRules } = extractFieldsForSchemaItem(
          schemaItem,
          kind,
          interfaceType,
          allInterfaceFields,
          allConditionFields,
          allFieldValues,
          ext.spec.conditionFields,
          isUnscoped,
        );

        if (fields.length === 0 && conditionalRules.length === 0) {
          continue;
        }

        mergedFields = mergeFieldList(mergedFields, fields);
        mergedRules.push(...conditionalRules);
        schemaIds.push(schemaItem.id);
        if (!appliedExtSeen.has(ext.metadata.id)) {
          appliedExtSeen.add(ext.metadata.id);
          appliedExtensionIds.push(ext.metadata.id);
        }
      }
    }

    result.push({
      extensionId: ownerExt.metadata.id,
      appliedExtensionIds,
      version: ownerExt.metadata.version,
      kind,
      kindDescription: kindObj?.description,
      interfaceType,
      interfaceTypeDescription: ifaceTypeObj?.description,
      schemaId: schemaIds[0] ?? matchedSchemaIds[0] ?? '',
      schemaIds,
      fields: mergedFields,
      conditionalRules: mergedRules,
    });
  }

  return result;
}
