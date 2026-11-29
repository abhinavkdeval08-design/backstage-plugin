import { Condition, RuntimeConditionsProfile } from '../profiles';
import {
  ConditionalRule,
  ConditionGenerationInput,
  FormFieldDescriptor,
  GenerateProfileOptions,
  JsonSchemaProperty,
} from './types';

/**
 * Validates a single value against its field descriptor constraints.
 */
function validateFieldValue(field: FormFieldDescriptor, val: unknown): unknown {
  if (field.type === 'integer') {
    let num: number;
    if (typeof val === 'number') {
      if (!Number.isInteger(val)) {
        throw new Error(`Field "${field.label}" must be a valid integer, got float: ${val}`);
      }
      num = val;
    } else {
      const str = String(val).trim();
      if (str === '' || !/^-?\d+$/.test(str)) {
        throw new Error(`Field "${field.label}" must be a valid integer, got: "${val}"`);
      }
      num = parseInt(str, 10);
    }

    if (field.minimum !== undefined && num < field.minimum) {
      throw new Error(`Field "${field.label}" must be at least ${field.minimum}, got: ${num}`);
    }
    if (field.maximum !== undefined && num > field.maximum) {
      throw new Error(`Field "${field.label}" must be at most ${field.maximum}, got: ${num}`);
    }
    return num;
  }

  if (field.type === 'number') {
    const num = Number(val);
    if (isNaN(num)) {
      throw new Error(`Field "${field.label}" must be a valid number, got: "${val}"`);
    }
    if (field.minimum !== undefined && num < field.minimum) {
      throw new Error(`Field "${field.label}" must be at least ${field.minimum}, got: ${num}`);
    }
    if (field.maximum !== undefined && num > field.maximum) {
      throw new Error(`Field "${field.label}" must be at most ${field.maximum}, got: ${num}`);
    }
    return num;
  }

  if (field.type === 'boolean') {
    if (val === true || val === 'true') return true;
    if (val === false || val === 'false') return false;
    throw new Error(`Field "${field.label}" must be a boolean (true or false), got: "${val}"`);
  }

  if (field.type === 'enum' && field.enumOptions) {
    const allowed = field.enumOptions.map(o => o.value);
    const sVal = String(val);
    if (!allowed.includes(sVal)) {
      throw new Error(
        `Field "${field.label}" must be one of [${allowed.join(', ')}], got: "${sVal}"`,
      );
    }
    return sVal;
  }

  return val;
}

/**
 * Evaluates whether submitted form values satisfy an if condition block.
 */
function evaluateIfCondition(
  ifSchema: JsonSchemaProperty,
  values: Record<string, unknown>,
): boolean {
  // 1. Evaluate if.properties
  if (ifSchema.properties) {
    for (const [propKey, propRule] of Object.entries(ifSchema.properties)) {
      if (propKey === 'interface' && propRule.properties) {
        for (const [ifaceKey, ifaceRule] of Object.entries(propRule.properties)) {
          const actualVal = values[ifaceKey] ?? values[`interface.${ifaceKey}`];
          if (ifaceRule.const !== undefined && actualVal !== ifaceRule.const) {
            return false;
          }
          if (Array.isArray(ifaceRule.enum) && !ifaceRule.enum.includes(actualVal as string)) {
            return false;
          }
        }
      } else {
        const actualVal = values[propKey];
        if (propRule.const !== undefined && actualVal !== propRule.const) {
          return false;
        }
        if (Array.isArray(propRule.enum) && !propRule.enum.includes(actualVal as string)) {
          return false;
        }
      }
    }
  }

  // 2. Evaluate if.required (checks presence of field)
  if (Array.isArray(ifSchema.required)) {
    for (const reqProp of ifSchema.required) {
      const val = values[reqProp] ?? values[`interface.${reqProp}`];
      if (val === undefined || val === null || val === '') {
        return false;
      }
    }
  }

  // 3. Evaluate if.not
  if (ifSchema.not) {
    return !evaluateIfCondition(ifSchema.not, values);
  }

  return true;
}

/**
 * Validates dynamic conditional rules (if/then) against submitted values.
 */
function validateConditionalRules(
  rules: ConditionalRule[] | undefined,
  fields: FormFieldDescriptor[],
  values: Record<string, unknown>,
  kind: string,
): void {
  if (!rules || rules.length === 0) return;

  const fieldLabelMap = new Map(fields.map(f => [f.name, f.label]));

  for (const rule of rules) {
    if (!rule.if || !rule.then) continue;

    const conditionMet = evaluateIfCondition(rule.if, values);
    if (!conditionMet) continue;

    // Condition met: verify then requirements
    const reqs: string[] = [];
    if (Array.isArray(rule.then.required)) {
      reqs.push(...rule.then.required);
    }
    const ifaceThen = rule.then.properties?.interface as JsonSchemaProperty | undefined;
    if (ifaceThen && Array.isArray(ifaceThen.required)) {
      reqs.push(...ifaceThen.required);
    }

    for (const reqField of reqs) {
      const val = values[reqField] ?? values[`interface.${reqField}`];
      const isMissing =
        val === undefined ||
        val === null ||
        (typeof val === 'string' && val.trim() === '') ||
        (Array.isArray(val) && val.length === 0);

      if (isMissing) {
        const label = fieldLabelMap.get(reqField) || reqField;
        throw new Error(
          `Field "${label}" (${reqField}) is required for condition kind "${kind}" under current configuration`,
        );
      }
    }
  }
}

/**
 * Builds a single spec-compliant Condition from form input.
 * Fully decoupled from Backstage Entity model.
 */
export function buildProfileCondition(input: ConditionGenerationInput): Condition {
  const { kind, interfaceType, name, optional, fields, conditionalRules, values } = input;

  if (!interfaceType || !interfaceType.trim()) {
    throw new Error(`interfaceType is required for condition kind "${kind}"`);
  }

  const condition: Condition = {
    kind,
    interface: {
      type: interfaceType.trim(),
    },
  };

  if (name && name.trim()) {
    condition.name = name.trim();
  }

  if (optional !== undefined) {
    if (typeof optional === 'string') {
      condition.optional = (optional as string).toLowerCase() === 'true';
    } else {
      condition.optional = Boolean(optional);
    }
  }

  // 1. Check static required fields and extract values
  for (const field of fields) {
    let val = values[field.name];

    const isBlank =
      val === undefined ||
      val === null ||
      (typeof val === 'string' && val.trim() === '');

    // Fall back to defaultValue if provided and value is missing or blank
    if (isBlank && field.defaultValue !== undefined) {
      val = field.defaultValue;
    }

    const isEmpty =
      val === undefined ||
      val === null ||
      (typeof val === 'string' && val.trim() === '');

    if (field.required && isEmpty) {
      throw new Error(
        `Field "${field.label}" (${field.name}) is required for condition kind "${kind}"`,
      );
    }

    if (!isEmpty) {
      const validated = validateFieldValue(field, val);
      if (field.location === 'interface') {
        condition.interface[field.name] = validated;
      } else {
        (condition as Record<string, unknown>)[field.name] = validated;
      }
    }
  }

  // 2. Validate dynamic conditional rules (e.g. if access == read_write -> persistence required)
  validateConditionalRules(conditionalRules, fields, values, kind);

  return condition;
}

/**
 * Derives a clean metadata name from workload URI.
 */
function deriveProfileName(options: GenerateProfileOptions): string {
  if (options.name && options.name.trim()) {
    return options.name.trim();
  }
  try {
    const cleanUri = options.workloadUri.replace(/\.git$/, '').replace(/\/+$/, '');
    const segments = cleanUri.split('/');
    const last = segments[segments.length - 1];
    if (last) {
      return `${last.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-profile`;
    }
  } catch {
    // fallback
  }
  return 'workload-profile';
}

/**
 * Builds a complete, spec-compliant RuntimeConditionsProfile.
 */
export function buildProfile(options: GenerateProfileOptions): RuntimeConditionsProfile {
  if (!options.workloadUri || !options.workloadUri.trim()) {
    throw new Error('workloadUri is required to generate a Runtime Conditions Profile');
  }

  const extensionSet = new Set<string>();
  for (const cond of options.conditions) {
    if (cond.extensionId) {
      extensionSet.add(cond.extensionId);
    }
  }

  const conditions: Condition[] = options.conditions.map(c => buildProfileCondition(c));

  const profile: RuntimeConditionsProfile = {
    metadata: {
      name: deriveProfileName(options),
    },
    workload: {
      uri: options.workloadUri.trim(),
    },
    extensions: Array.from(extensionSet),
    conditions,
  };

  if (options.workloadVersion && options.workloadVersion.trim()) {
    profile.workload.version = options.workloadVersion.trim();
  }

  return profile;
}

/**
 * Formats a string value for YAML. Safely quotes strings starting with numbers,
 * special characters, hyphens, or matching YAML keywords.
 */
function formatYamlString(val: string): string {
  if (val.includes('\n')) {
    return JSON.stringify(val);
  }

  // Pure safe identifier: starts with ASCII letter, only letters, digits, underscores, or dots
  const isSafeIdentifier = /^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(val);
  const isReservedKeyword = /^(true|false|null|yes|no|on|off|y|n)$/i.test(val);

  if (isSafeIdentifier && !isReservedKeyword) {
    return val;
  }

  return JSON.stringify(val);
}

/**
 * Recursively formats an arbitrary value into clean canonical YAML lines with indentation.
 */
function formatYamlValue(val: unknown, indentLevel: number): string {
  const indent = '  '.repeat(indentLevel);

  if (val === null || val === undefined) {
    return 'null';
  }

  if (typeof val === 'boolean') {
    return val ? 'true' : 'false';
  }

  if (typeof val === 'number') {
    return String(val);
  }

  if (typeof val === 'string') {
    return formatYamlString(val);
  }

  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    const lines: string[] = [];
    for (const item of val) {
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        const entries = Object.entries(item);
        if (entries.length === 0) {
          lines.push(`${indent}- {}`);
        } else {
          const [firstKey, firstVal] = entries[0];
          if (typeof firstVal === 'object' && firstVal !== null) {
            if (Array.isArray(firstVal) && firstVal.length === 0) {
              lines.push(`${indent}- ${firstKey}: []`);
            } else if (!Array.isArray(firstVal) && Object.keys(firstVal).length === 0) {
              lines.push(`${indent}- ${firstKey}: {}`);
            } else {
              lines.push(`${indent}- ${firstKey}:\n${formatYamlValue(firstVal, indentLevel + 2)}`);
            }
          } else {
            lines.push(`${indent}- ${firstKey}: ${formatYamlValue(firstVal, indentLevel + 1)}`);
          }

          for (let i = 1; i < entries.length; i++) {
            const [k, v] = entries[i];
            if (typeof v === 'object' && v !== null) {
              if (Array.isArray(v) && v.length === 0) {
                lines.push(`${indent}  ${k}: []`);
              } else if (!Array.isArray(v) && Object.keys(v).length === 0) {
                lines.push(`${indent}  ${k}: {}`);
              } else {
                lines.push(`${indent}  ${k}:\n${formatYamlValue(v, indentLevel + 2)}`);
              }
            } else {
              lines.push(`${indent}  ${k}: ${formatYamlValue(v, indentLevel + 1)}`);
            }
          }
        }
      } else {
        lines.push(`${indent}- ${formatYamlValue(item, indentLevel + 1)}`);
      }
    }
    return lines.join('\n');
  }

  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    const lines: string[] = [];
    for (const [k, v] of entries) {
      if (v === undefined) continue;
      if (typeof v === 'object' && v !== null) {
        if (Array.isArray(v) && v.length === 0) {
          lines.push(`${indent}${k}: []`);
        } else if (!Array.isArray(v) && Object.keys(v).length === 0) {
          lines.push(`${indent}${k}: {}`);
        } else {
          lines.push(`${indent}${k}:\n${formatYamlValue(v, indentLevel + 1)}`);
        }
      } else {
        lines.push(`${indent}${k}: ${formatYamlValue(v, indentLevel + 1)}`);
      }
    }
    return lines.join('\n');
  }

  return JSON.stringify(val);
}

/**
 * Serializes a RuntimeConditionsProfile to canonical YAML format.
 * Produces 100% valid, spec-compliant YAML with safe string escaping and nested support.
 */
export function serializeProfileToYaml(profile: RuntimeConditionsProfile): string {
  const rootObj: Record<string, unknown> = {
    apiVersion: 'runtimeconditions.io/v1alpha1',
    kind: 'RuntimeConditionsProfile',
    metadata: profile.metadata,
    workload: profile.workload,
    extensions: profile.extensions,
    conditions: profile.conditions,
  };

  return formatYamlValue(rootObj, 0) + '\n';
}
