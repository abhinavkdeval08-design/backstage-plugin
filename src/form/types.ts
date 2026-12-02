/**
 * Core type definitions for Runtime Conditions Extension definitions and Dynamic Form generation.
 * Decoupled from Backstage UI to allow reuse across CLI and runtimeconditions.io web playground.
 */

export interface ExtensionMetadata {
  id: string;
  version?: string;
  description?: string;
}

export interface ExtensionKind {
  name: string;
  description?: string;
}

export interface ExtensionInterfaceType {
  name: string;
  targetKind: string;
  description?: string;
}

export interface ExtensionConditionField {
  name: string;
  appliesToKinds?: string[];
  appliesToInterfaceTypes?: string[];
  description?: string;
}

export interface ExtensionInterfaceField {
  name: string;
  targetKind: string;
  targetType: string;
  description?: string;
}

export interface ExtensionFieldValue {
  field: string;
  targetKind: string;
  targetType: string;
  values: string[];
  valueDescriptions?: Record<string, string>;
}

export interface JsonSchemaProperty {
  type?: string | string[];
  enum?: (string | number | boolean)[];
  const?: unknown;
  description?: string;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  default?: unknown;
  required?: string[];
  properties?: Record<string, JsonSchemaProperty>;
  additionalProperties?: boolean | JsonSchemaProperty;
  items?: JsonSchemaProperty | JsonSchemaProperty[];
  oneOf?: JsonSchemaProperty[];
  anyOf?: JsonSchemaProperty[];
  allOf?: JsonSchemaProperty[];
  if?: JsonSchemaProperty;
  then?: JsonSchemaProperty;
  else?: JsonSchemaProperty;
  not?: JsonSchemaProperty;
  $ref?: string;
  $defs?: Record<string, JsonSchemaProperty>;
  definitions?: Record<string, JsonSchemaProperty>;
  [key: string]: unknown;
}

export interface ExtensionSchemaItem {
  id: string;
  appliesToKind: string;
  appliesToInterfaceType: string;
  description?: string;
  schema: JsonSchemaProperty;
}

export interface RuntimeConditionsExtensionDefinition {
  apiVersion: string;
  kind: 'RuntimeConditionsExtensionDefinition';
  metadata: ExtensionMetadata;
  spec: {
    kinds: ExtensionKind[];
    interfaceTypes: ExtensionInterfaceType[];
    conditionFields?: ExtensionConditionField[];
    interfaceFields?: ExtensionInterfaceField[];
    fieldValues?: ExtensionFieldValue[];
    schemas: ExtensionSchemaItem[];
  };
}

export type FormFieldType = 'string' | 'integer' | 'number' | 'boolean' | 'enum' | 'object' | 'array';

export interface FormEnumOption {
  value: string;
  label: string;
  description?: string;
}

export interface FormFieldDescriptor {
  name: string;
  path: string; // e.g. 'interface.count', 'interface.spec.uri', or 'configuration'
  location: 'interface' | 'condition';
  label: string;
  description?: string;
  type: FormFieldType;
  required: boolean;
  constValue?: unknown;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  enumOptions?: FormEnumOption[];
  children?: FormFieldDescriptor[];
  itemDescriptor?: FormFieldDescriptor;
  variants?: FormFieldDescriptor[];
  /** Descriptor for the values of a map-like object (additionalProperties). */
  mapValueDescriptor?: FormFieldDescriptor;
  isRecursiveRef?: boolean;
  /** The $ref this node points back to, when isRecursiveRef is true. */
  recursiveRef?: string;
}

export interface ConditionalRule {
  if?: JsonSchemaProperty;
  then?: JsonSchemaProperty;
}

export interface ExtractedConditionForm {
  extensionId: string;
  version?: string;
  kind: string;
  kindDescription?: string;
  interfaceType: string;
  interfaceTypeDescription?: string;
  schemaId: string;
  fields: FormFieldDescriptor[];
  conditionalRules: ConditionalRule[];
}
