/**
 * Core type definitions for Runtime Conditions Extension definitions and Dynamic Form generation.
 * Decoupled from Backstage UI to allow reuse across CLI and runtimeconditions.io web playground.
 */

import type { JSONSchema7 } from 'json-schema';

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

/** A dependency on another extension, by bare ID or `{ id, version? }`. */
export type ExtensionDependency = string | { id: string; version?: string };

export interface ExtensionSchemaItem {
  id: string;
  /**
   * Optional scope fields. The extension spec (sixth draft, section 6.4) defines both as optional:
   * "Omitted scope fields do not restrict applicability", so a schema with neither applies to
   * every Condition.
   */
  appliesToKind?: string;
  appliesToInterfaceType?: string;
  description?: string;
  schema: JSONSchema7;
}

export interface RuntimeConditionsExtensionDefinition {
  apiVersion: string;
  kind: 'RuntimeConditionsExtensionDefinition';
  metadata: ExtensionMetadata;
  spec: {
    dependencies?: ExtensionDependency[];
    /** May be omitted by additive extensions that declare `dependencies`. */
    kinds?: ExtensionKind[];
    /** May be omitted by additive extensions that declare `dependencies`. */
    interfaceTypes?: ExtensionInterfaceType[];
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
  /**
   * What `if` and `then` are written against: the whole Condition (`condition`, the default) or
   * only its `interface` object (`interface`, for rules declared inside the `interface` schema).
   */
  scope?: 'condition' | 'interface';
  if?: JSONSchema7;
  then?: JSONSchema7;
}

export interface ExtractedConditionForm {
  extensionId: string;
  /** Ordered extension IDs that contributed to this form (base extension -> additive extensions). */
  appliedExtensionIds?: string[];
  version?: string;
  kind: string;
  kindDescription?: string;
  interfaceType: string;
  interfaceTypeDescription?: string;
  schemaId: string;
  /** Ordered schema IDs merged into this form when multiple schemas apply. */
  schemaIds?: string[];
  fields: FormFieldDescriptor[];
  conditionalRules: ConditionalRule[];
}
