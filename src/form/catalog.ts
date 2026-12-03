import type { JSONSchema7, JSONSchema7Definition, JSONSchema7TypeName } from 'json-schema';
import {
  ConditionalRule,
  ExtensionDependency,
  ExtensionSchemaItem,
  ExtractedConditionForm,
  FormEnumOption,
  FormFieldDescriptor,
  FormFieldType,
  RuntimeConditionsExtensionDefinition,
} from './types';

interface ExtractionContext {
  ext: RuntimeConditionsExtensionDefinition;
  schemaItem: ExtensionSchemaItem;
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

  if (isSchemaObject(schema.if) && isSchemaObject(schema.then)) {
    rules.push({ if: schema.if, then: schema.then });
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      if (isSchemaObject(sub) && isSchemaObject(sub.if) && isSchemaObject(sub.then)) {
        rules.push({ if: sub.if, then: sub.then });
      }
    }
  }

  // Also check interface-level if/then if present
  const iface = schema.properties?.interface;
  if (isSchemaObject(iface)) {
    if (isSchemaObject(iface.if) && isSchemaObject(iface.then)) {
      rules.push({ if: iface.if, then: iface.then });
    }
    if (Array.isArray(iface.allOf)) {
      for (const sub of iface.allOf) {
        if (isSchemaObject(sub) && isSchemaObject(sub.if) && isSchemaObject(sub.then)) {
          rules.push({ if: sub.if, then: sub.then });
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

  // Match on the canonical dotted path first; keep the bare-name check for top-level paths
  // (`interface.<name>` or `<name>`) for backward compatibility with the original flat lookup,
  // while preventing nested leaves from inheriting a top-level entry with the same property name.
  const fieldValueMatch = ctx.ext.spec.fieldValues?.find(
    fv =>
      fv.targetKind === ctx.schemaItem.appliesToKind &&
      fv.targetType === ctx.schemaItem.appliesToInterfaceType &&
      (fv.field === path || ((path === `interface.${name}` || path === name) && fv.field === name)),
  );

  return schemaProp.enum.map(val => {
    const strVal = String(val);
    return {
      value: strVal,
      label: strVal.charAt(0).toUpperCase() + strVal.slice(1),
      description: fieldValueMatch?.valueDescriptions?.[strVal],
    };
  });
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
    (location === 'interface' ? `Specifies ${name}` : `Condition property ${name}`);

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
 * Extracts form field descriptors from an extension definition.
 * Recursively extracts nested objects, arrays, $ref/$defs, and union variants.
 */
export function extractConditionForms(
  ext: RuntimeConditionsExtensionDefinition,
): ExtractedConditionForm[] {
  const result: ExtractedConditionForm[] = [];

  for (const schemaItem of ext.spec.schemas) {
    const kindObj = (ext.spec.kinds ?? []).find(
      k => k.name === schemaItem.appliesToKind,
    );
    const ifaceTypeObj = (ext.spec.interfaceTypes ?? []).find(
      i =>
        i.name === schemaItem.appliesToInterfaceType &&
        i.targetKind === schemaItem.appliesToKind,
    );

    const fields: FormFieldDescriptor[] = [];
    const schemaObj = schemaItem.schema ?? {};
    const conditionalRules = extractConditionalRules(schemaObj);
    const ctx: ExtractionContext = {
      ext,
      schemaItem,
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

    for (const [propName, propVal] of Object.entries(ifaceProps)) {
      if (!isSchemaObject(propVal) || 'const' in propVal) {
        continue;
      }

      const fieldDoc = ext.spec.interfaceFields?.find(
        f =>
          f.targetKind === schemaItem.appliesToKind &&
          f.targetType === schemaItem.appliesToInterfaceType &&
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

      // Look up the extension's documentation for this condition-level field. A conditionFields
      // entry documents this property when its name matches AND it targets this schema's kind and
      // interface type. An entry that omits appliesToKinds / appliesToInterfaceTypes is untargeted
      // and so applies to every kind / interface type.
      const condDoc = ext.spec.conditionFields?.find(
        cf =>
          cf.name === propName &&
          (!cf.appliesToKinds || cf.appliesToKinds.includes(schemaItem.appliesToKind)) &&
          (!cf.appliesToInterfaceTypes || cf.appliesToInterfaceTypes.includes(schemaItem.appliesToInterfaceType)),
      );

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

    result.push({
      extensionId: ext.metadata.id,
      version: ext.metadata.version,
      kind: schemaItem.appliesToKind,
      kindDescription: kindObj?.description,
      interfaceType: schemaItem.appliesToInterfaceType,
      interfaceTypeDescription: ifaceTypeObj?.description,
      schemaId: schemaItem.id,
      fields,
      conditionalRules,
    });
  }

  return result;
}
