import {
  ConditionalRule,
  ExtractedConditionForm,
  FormEnumOption,
  FormFieldDescriptor,
  FormFieldType,
  JsonSchemaProperty,
  RuntimeConditionsExtensionDefinition,
} from './types';

/**
 * Formats camelCase/snake_case property names into human-readable labels.
 */
export function formatFieldLabel(propName: string): string {
  if (!propName) return '';

  let s = propName;

  // Split camelCase & transition boundaries
  s = s
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .trim();

  const words = s.split(/\s+/).map(word => {
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });

  return words.join(' ');
}

/**
 * Validates and parses a raw extension object into a type-safe definition.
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

  if (!def.spec?.kinds || !Array.isArray(def.spec.kinds)) {
    throw new Error('Extension definition missing spec.kinds array');
  }

  if (!def.spec?.interfaceTypes || !Array.isArray(def.spec.interfaceTypes)) {
    throw new Error('Extension definition missing spec.interfaceTypes array');
  }

  if (!def.spec?.schemas || !Array.isArray(def.spec.schemas)) {
    throw new Error('Extension definition missing spec.schemas array');
  }

  return def as RuntimeConditionsExtensionDefinition;
}

/**
 * Collects statically required field names (unconditionally required across all inputs).
 * Excludes conditional (if/then) requirements to prevent false rejections.
 */
function collectStaticRequiredFields(
  schema: JsonSchemaProperty,
  targetScope: 'interface' | 'condition',
): Set<string> {
  const reqs = new Set<string>();

  if (targetScope === 'condition') {
    if (Array.isArray(schema.required)) {
      schema.required.forEach(r => reqs.add(r));
    }
  } else {
    const iface = schema.properties?.interface as JsonSchemaProperty | undefined;
    if (iface && Array.isArray(iface.required)) {
      iface.required.forEach(r => reqs.add(r));
    }
  }

  return reqs;
}

/**
 * Extracts conditional rules (if/then blocks) from root schema and allOf blocks.
 */
function extractConditionalRules(schema: JsonSchemaProperty): ConditionalRule[] {
  const rules: ConditionalRule[] = [];

  if (schema.if && schema.then) {
    rules.push({ if: schema.if, then: schema.then });
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      if (sub.if && sub.then) {
        rules.push({ if: sub.if, then: sub.then });
      }
    }
  }

  // Also check interface-level if/then if present
  const iface = schema.properties?.interface as JsonSchemaProperty | undefined;
  if (iface) {
    if (iface.if && iface.then) {
      rules.push({ if: iface.if, then: iface.then });
    }
    if (Array.isArray(iface.allOf)) {
      for (const sub of iface.allOf) {
        if (sub.if && sub.then) {
          rules.push({ if: sub.if, then: sub.then });
        }
      }
    }
  }

  return rules;
}

/**
 * Extracts form field descriptors from an extension definition.
 * Covers interface fields, condition-level fields (e.g. env, configuration),
 * enums with descriptions, and dynamic validation metadata.
 */
export function extractConditionForms(
  ext: RuntimeConditionsExtensionDefinition,
): ExtractedConditionForm[] {
  const result: ExtractedConditionForm[] = [];

  for (const schemaItem of ext.spec.schemas) {
    const kindObj = ext.spec.kinds.find(
      k => k.name === schemaItem.appliesToKind,
    );
    const ifaceTypeObj = ext.spec.interfaceTypes.find(
      i =>
        i.name === schemaItem.appliesToInterfaceType &&
        i.targetKind === schemaItem.appliesToKind,
    );

    const fields: FormFieldDescriptor[] = [];
    const schemaObj = schemaItem.schema ?? {};
    const conditionalRules = extractConditionalRules(schemaObj);

    // 1. Extract Interface fields (if interface property exists)
    const ifaceSchema = schemaObj.properties?.interface as JsonSchemaProperty | undefined;
    const ifaceProps = ifaceSchema?.properties ?? {};
    const ifaceRequiredSet = collectStaticRequiredFields(schemaObj, 'interface');

    for (const [propName, propVal] of Object.entries(ifaceProps)) {
      if (propVal && typeof propVal === 'object' && 'const' in propVal) {
        continue;
      }

      const pSchema = (propVal || {}) as JsonSchemaProperty;
      const isRequired = ifaceRequiredSet.has(propName);

      let fieldType: FormFieldType = 'string';
      let enumOptions: FormEnumOption[] | undefined;

      if (Array.isArray(pSchema.enum)) {
        fieldType = 'enum';
        const fieldValueMatch = ext.spec.fieldValues?.find(
          fv =>
            fv.targetKind === schemaItem.appliesToKind &&
            fv.targetType === schemaItem.appliesToInterfaceType &&
            (fv.field === `interface.${propName}` || fv.field === propName),
        );

        enumOptions = pSchema.enum.map(val => {
          const sVal = String(val);
          const desc = fieldValueMatch?.valueDescriptions?.[sVal];
          return {
            value: sVal,
            label: sVal.charAt(0).toUpperCase() + sVal.slice(1),
            description: desc,
          };
        });
      } else if (pSchema.type) {
        fieldType = pSchema.type as FormFieldType;
      }

      const fieldDoc = ext.spec.interfaceFields?.find(
        f =>
          f.targetKind === schemaItem.appliesToKind &&
          f.targetType === schemaItem.appliesToInterfaceType &&
          f.name === propName,
      );

      const description =
        fieldDoc?.description ||
        pSchema.description ||
        `Specifies ${propName}`;

      fields.push({
        name: propName,
        path: `interface.${propName}`,
        location: 'interface',
        label: formatFieldLabel(propName),
        description,
        type: fieldType,
        required: isRequired,
        minimum: pSchema.minimum,
        maximum: pSchema.maximum,
        pattern: typeof pSchema.pattern === 'string' ? pSchema.pattern : undefined,
        enumOptions,
      });
    }

    // 2. Extract Condition-level fields (e.g. env, configuration)
    const rootProps = schemaObj.properties ?? {};
    const conditionRequiredSet = collectStaticRequiredFields(schemaObj, 'condition');

    for (const [propName, propVal] of Object.entries(rootProps)) {
      if (['kind', 'interface', 'name', 'optional'].includes(propName)) {
        continue;
      }

      const pSchema = (propVal || {}) as JsonSchemaProperty;
      const isRequired = conditionRequiredSet.has(propName);

      let fieldType: FormFieldType = 'string';
      if (pSchema.type) {
        fieldType = pSchema.type as FormFieldType;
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

      const description =
        condDoc?.description ||
        pSchema.description ||
        `Condition property ${propName}`;

      fields.push({
        name: propName,
        path: propName,
        location: 'condition',
        label: formatFieldLabel(propName),
        description,
        type: fieldType,
        required: isRequired,
        minimum: pSchema.minimum,
        maximum: pSchema.maximum,
        pattern: typeof pSchema.pattern === 'string' ? pSchema.pattern : undefined,
      });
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
