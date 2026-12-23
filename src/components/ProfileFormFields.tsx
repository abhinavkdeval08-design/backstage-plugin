/** Renders the inputs for the field descriptors that `extractConditionForms` returns. */

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { parse } from 'yaml';
import { InvalidInput } from '../form/draft';
import type { FieldError } from '../form/generator';
import type { FormFieldDescriptor } from '../form/types';

export const controlStyle = {
  font: 'inherit',
  border: '1px solid rgba(128, 128, 128, 0.6)',
  borderRadius: 4,
  padding: '4px 8px',
  maxWidth: '100%',
};

const groupStyle = {
  border: '1px solid rgba(128, 128, 128, 0.35)',
  borderRadius: 4,
  margin: '8px 0',
  padding: 8,
};

interface FieldProps {
  field: FormFieldDescriptor;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Where the value sits, in the same notation as `FieldError.path`. */
  path: string;
  errors: FieldError[];
  /** Shown instead of the field name, e.g. for a map entry. */
  label?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function withKey(value: unknown, key: string, item: unknown): Record<string, unknown> | undefined {
  const next = { ...(isRecord(value) ? value : {}) };
  if (item === undefined) delete next[key];
  else next[key] = item;
  return Object.keys(next).length > 0 ? next : undefined;
}

/** Ids that stay with a row when rows above it are removed. */
function useRowIds() {
  const last = useRef(0);
  return () => ++last.current;
}

function ErrorText({ path, errors }: { path: string; errors: FieldError[] }) {
  const own = errors.filter(error => error.path === path);
  if (own.length === 0) return null;
  return (
    <div role="alert" style={{ color: '#d32f2f' }}>
      {own.map(error => error.message).join('; ')}
    </div>
  );
}

function Row({ field, path, errors, label, children }: FieldProps & { children: ReactNode }) {
  return (
    <div style={{ margin: '8px 0' }}>
      <label>
        <span style={{ fontWeight: 600, marginRight: 8 }}>
          {label ?? field.label}
          {field.required ? ' *' : ''}
        </span>
        {children}
      </label>
      {field.description && <div style={{ opacity: 0.75 }}>{field.description}</div>}
      <ErrorText path={path} errors={errors} />
    </div>
  );
}

function Group({ field, path, errors, label, children }: FieldProps & { children: ReactNode }) {
  return (
    <fieldset style={groupStyle}>
      <legend style={{ fontWeight: 600 }}>
        {label ?? field.label}
        {field.required ? ' *' : ''}
      </legend>
      {field.description && <div style={{ opacity: 0.75 }}>{field.description}</div>}
      <ErrorText path={path} errors={errors} />
      {children}
    </fieldset>
  );
}

/** For values no descriptor spells out: free-form objects and recursive schemas. */
function YamlField(props: FieldProps) {
  const [text, setText] = useState('');
  const change = (next: string) => {
    setText(next);
    if (!next.trim()) return props.onChange(undefined);
    try {
      return props.onChange(parse(next));
    } catch {
      return props.onChange(new InvalidInput('is not valid YAML'));
    }
  };
  return (
    <Row {...props}>
      <textarea
        style={{ ...controlStyle, width: '100%', display: 'block' }}
        rows={4}
        placeholder="YAML or JSON"
        value={text}
        onChange={event => change(event.target.value)}
      />
    </Row>
  );
}

function variantLabel(variant: FormFieldDescriptor, index: number): string {
  const keys = variant.children?.map(child => child.name).join(', ');
  const choices = variant.enumOptions?.map(option => option.value) ?? [];
  let shape: string = variant.type;
  if (keys) shape = `object with ${keys}`;
  else if (choices.length > 0) {
    shape = `one of ${choices.slice(0, 3).join(', ')}${choices.length > 3 ? ', …' : ''}`;
  }
  return `Option ${index + 1}: ${shape}`;
}

function VariantField(props: FieldProps) {
  const { field, label, onChange } = props;
  const variants = field.variants ?? [];
  const [selected, setSelected] = useState(0);
  return (
    <Group {...props}>
      <select
        style={controlStyle}
        aria-label={`Shape of ${label ?? field.label}`}
        value={selected}
        onChange={event => {
          setSelected(Number(event.target.value));
          onChange(undefined);
        }}
      >
        {variants.map((variant, index) => (
          <option key={variant.name} value={index}>
            {variantLabel(variant, index)}
          </option>
        ))}
      </select>
      <Field
        {...props}
        key={selected}
        field={{ ...variants[selected], label: field.label, required: field.required, description: undefined }}
        label="Value"
        errors={props.errors}
      />
    </Group>
  );
}

function ArrayField(props: FieldProps & { item: FormFieldDescriptor }) {
  const { field, item, value, onChange, path, errors, label } = props;
  const items = Array.isArray(value) ? value : [];
  const nextId = useRowIds();
  const [ids, setIds] = useState<number[]>(() => items.map(nextId));
  const name = label ?? field.label;

  return (
    <Group {...props}>
      {ids.map((id, index) => (
        <div key={id}>
          <Field
            field={item}
            label={`${name} ${index + 1}`}
            value={items[index]}
            onChange={next => onChange(ids.map((_, at) => (at === index ? next : items[at])))}
            path={`${path}[${index}]`}
            errors={errors}
          />
          <button
            type="button"
            style={controlStyle}
            onClick={() => {
              setIds(ids.filter(other => other !== id));
              const rest = ids.map((_, at) => items[at]).filter((_, at) => at !== index);
              onChange(rest.length > 0 ? rest : undefined);
            }}
          >
            Remove {name} {index + 1}
          </button>
        </div>
      ))}
      <button type="button" style={controlStyle} onClick={() => setIds([...ids, nextId()])}>
        Add to {name}
      </button>
    </Group>
  );
}

interface Entry {
  id: number;
  key: string;
  value: unknown;
}

function MapField(props: FieldProps & { entry: FormFieldDescriptor }) {
  const { field, entry, value, onChange, path, errors, label } = props;
  const fixed = new Set(field.children?.map(child => child.name));
  const nextId = useRowIds();
  const [rows, setRows] = useState<Entry[]>([]);
  const name = label ?? field.label;

  const update = (next: Entry[]) => {
    setRows(next);
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(isRecord(value) ? value : {})) {
      if (fixed.has(key)) out[key] = item;
    }
    next.forEach((row, index) => {
      const key = row.key.trim();
      const slot = key || `(entry ${index + 1})`;
      if (!key) {
        if (row.value !== undefined) out[slot] = new InvalidInput('needs a key');
      } else if (key in out || fixed.has(key)) {
        out[`${key} (entry ${index + 1})`] = new InvalidInput('repeats a key');
      } else if (row.value !== undefined) {
        out[key] = row.value;
      }
    });
    onChange(Object.keys(out).length > 0 ? out : undefined);
  };

  return (
    <>
      {rows.map((row, index) => (
        <div key={row.id} style={groupStyle}>
          <input
            style={controlStyle}
            aria-label={`${name} key ${index + 1}`}
            placeholder="key"
            value={row.key}
            onChange={event =>
              update(rows.map(r => (r.id === row.id ? { ...r, key: event.target.value } : r)))
            }
          />
          <Field
            field={entry}
            label={`${name} value ${index + 1}`}
            value={row.value}
            onChange={next => update(rows.map(r => (r.id === row.id ? { ...r, value: next } : r)))}
            path={`${path}.${row.key.trim()}`}
            errors={errors}
          />
          <button type="button" style={controlStyle} onClick={() => update(rows.filter(r => r.id !== row.id))}>
            Remove {name} entry {index + 1}
          </button>
        </div>
      ))}
      <button
        type="button"
        style={controlStyle}
        onClick={() => setRows([...rows, { id: nextId(), key: '', value: undefined }])}
      >
        Add {name} entry
      </button>
    </>
  );
}

export function Field(props: FieldProps): JSX.Element {
  const { field, value, onChange, path, errors } = props;

  if (field.isRecursiveRef) return <YamlField {...props} />;

  if (field.constValue !== undefined) {
    const fixed = JSON.stringify(field.constValue);
    return (
      <Row {...props}>
        {field.required ? (
          <code>{fixed}</code>
        ) : (
          <>
            <input
              type="checkbox"
              checked={value !== undefined}
              onChange={event => onChange(event.target.checked ? field.constValue : undefined)}
            />{' '}
            <code>{fixed}</code>
          </>
        )}
      </Row>
    );
  }

  if (field.variants?.length) return <VariantField {...props} />;

  if (field.type === 'object') {
    const { children, mapValueDescriptor } = field;
    if (!children?.length && !mapValueDescriptor) return <YamlField {...props} />;
    return (
      <Group {...props}>
        {children?.map(child => (
          <Field
            key={child.name}
            field={child}
            value={isRecord(value) ? value[child.name] : undefined}
            onChange={next => onChange(withKey(value, child.name, next))}
            path={`${path}.${child.name}`}
            errors={errors}
          />
        ))}
        {mapValueDescriptor && <MapField {...props} entry={mapValueDescriptor} />}
      </Group>
    );
  }

  if (field.type === 'array') {
    if (!field.itemDescriptor) return <YamlField {...props} />;
    return <ArrayField {...props} item={field.itemDescriptor} />;
  }

  if (field.type === 'enum' || field.type === 'boolean') {
    const options =
      field.type === 'boolean'
        ? [
            { value: 'true', label: 'true', description: undefined },
            { value: 'false', label: 'false', description: undefined },
          ]
        : field.enumOptions ?? [];
    const current = value === undefined ? '' : String(value);
    const help = options.find(option => option.value === current)?.description;
    return (
      <Row {...props}>
        <select
          style={controlStyle}
          value={current}
          onChange={event => {
            const next = event.target.value;
            if (!next) onChange(undefined);
            else onChange(field.type === 'boolean' ? next === 'true' : next);
          }}
        >
          <option value="">Not set</option>
          {options.map(option => (
            <option key={option.value} value={option.value}>
              {option.value}
            </option>
          ))}
        </select>
        {help && <span style={{ marginLeft: 8, opacity: 0.75 }}>{help}</span>}
      </Row>
    );
  }

  return (
    <Row {...props}>
      <input
        style={controlStyle}
        inputMode={field.type === 'string' ? undefined : 'decimal'}
        value={typeof value === 'string' ? value : ''}
        onChange={event => onChange(event.target.value || undefined)}
      />
    </Row>
  );
}
