/** Builds a Profile from forms generated out of the extensions in the configured catalogs. */

import { useMemo, useRef, useState } from 'react';
import useAsync from 'react-use/esm/useAsync';
import { extractConditionForms, resolveExtensionChain } from '../form/catalog';
import {
  checkProfileName,
  disambiguatingExtension,
  findExtensionConflict,
  findInvalidInputs,
} from '../form/draft';
import {
  buildProfile,
  FieldError,
  ProfileGenerationError,
  serializeProfileToYaml,
} from '../form/generator';
import type { ExtractedConditionForm, RuntimeConditionsExtensionDefinition } from '../form/types';
import { validateAgainstExtensions } from '../form/validate';
import { ExtensionCatalog } from '../loader/extensionCatalog';
import type { CatalogEntry, FetchLike } from '../loader/types';
import { controlStyle, Field } from './ProfileFormFields';

export interface ProfileFormProps {
  catalogUrls: string[];
  /** Has to equal the Component's source location, or the profile will not show up on it. */
  workloadUri: string;
  defaultName: string;
  fetchFn?: FetchLike;
}

interface DraftCondition {
  id: number;
  form: ExtractedConditionForm;
  /** The form's extensions and their dependencies. */
  definitions: RuntimeConditionsExtensionDefinition[];
  name: string;
  optional: boolean;
  values: Record<string, unknown>;
}

interface Offer {
  /** Unique across catalogs. */
  id: string;
  group: string;
  entry: CatalogEntry;
  catalog: ExtensionCatalog;
}

function fieldPath(location: 'interface' | 'condition', name: string): string {
  return location === 'interface' ? `interface.${name}` : name;
}

export const ProfileForm = ({ catalogUrls, workloadUri, defaultName, fetchFn }: ProfileFormProps) => {
  const urls = catalogUrls.join('\n');
  const catalogs = useMemo(
    () => urls.split('\n').filter(Boolean).map(url => ({ url, catalog: ExtensionCatalog.fromUrl(url, fetchFn) })),
    [urls, fetchFn],
  );

  const listed = useAsync(async () => {
    const results = await Promise.all(
      catalogs.map(async ({ url, catalog }) => {
        try {
          const entries = await catalog.list();
          const offers: Offer[] = entries.map(entry => ({
            id: `${url} ${entry.key}`,
            group: `${entry.namespace}/${entry.name}${catalogs.length > 1 ? ` (${url})` : ''}`,
            entry,
            catalog,
          }));
          return { offers, problem: undefined };
        } catch (error) {
          return { offers: [] as Offer[], problem: (error as Error).message };
        }
      }),
    );
    return {
      offers: results.flatMap(r => r.offers),
      problems: results.flatMap(r => (r.problem ? [r.problem] : [])),
    };
  }, [catalogs]);

  const offers = listed.value?.offers ?? [];
  const groups = [...new Set(offers.map(offer => offer.group))];

  const [group, setGroup] = useState('');
  const [offerId, setOfferId] = useState('');
  const releases = offers.filter(offer => offer.group === group);
  const offer = releases.find(release => release.id === offerId);

  const loaded = useAsync(async () => {
    if (!offer) return undefined;
    const { extension, registry } = await offer.catalog.resolve(offer.entry);
    const definitions = resolveExtensionChain(extension, registry);
    return { id: offer.id, definitions, forms: extractConditionForms(extension, registry) };
  }, [offer?.id]);
  // `useAsync` still holds the previous release for one render after the selection changes.
  const current = loaded.value?.id === offer?.id ? loaded.value : undefined;

  const nextId = useRef(0);
  const [conditions, setConditions] = useState<DraftCondition[]>([]);
  const [name, setName] = useState(defaultName);
  const [version, setVersion] = useState('');
  const [yaml, setYaml] = useState<string>();
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [conflict, setConflict] = useState<string>();

  /** Any edit makes the YAML and the errors on screen out of date. */
  const touched = () => {
    setYaml(undefined);
    setErrors([]);
    setConflict(undefined);
  };

  const change = (id: number, patch: Partial<DraftCondition>) => {
    touched();
    setConditions(all => all.map(c => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addCondition = (form: ExtractedConditionForm) => {
    if (!current) return;
    touched();
    const problem = findExtensionConflict([
      ...conditions.flatMap(c => c.definitions),
      ...current.definitions,
    ]);
    if (problem) {
      setConflict(problem);
      return;
    }
    nextId.current += 1;
    setConditions([
      ...conditions,
      { id: nextId.current, form, definitions: current.definitions, name: '', optional: false, values: {} },
    ]);
  };

  const generate = () => {
    setYaml(undefined);
    const badName = checkProfileName(name);
    const invalid = [
      ...(badName ? [badName] : []),
      ...conditions.flatMap((c, index) => findInvalidInputs(c.values, `conditions[${index}]`)),
    ];
    if (invalid.length > 0) {
      setErrors(invalid);
      return;
    }
    const definitions = conditions.flatMap(c => c.definitions);
    try {
      const profile = buildProfile({
        name,
        workloadUri,
        workloadVersion: version,
        conditions: conditions.map(c => ({
          form: c.form,
          values: c.values,
          name: c.name,
          optional: c.optional || undefined,
          extension: disambiguatingExtension(c.form, definitions),
        })),
      });
      const rejected = validateAgainstExtensions(profile, definitions);
      setErrors(rejected);
      if (rejected.length === 0) setYaml(serializeProfileToYaml(profile));
    } catch (error) {
      if (!(error instanceof ProfileGenerationError)) throw error;
      setErrors(error.errors);
    }
  };

  return (
    <div>
      <p>
        Workload: <code>{workloadUri}</code>
      </p>
      <p>
        <label>
          Profile name <input style={controlStyle} value={name} onChange={e => { touched(); setName(e.target.value); }} />
        </label>{' '}
        <label>
          Workload version <input style={controlStyle} value={version} onChange={e => { touched(); setVersion(e.target.value); }} />
        </label>
      </p>

      {listed.loading && <p>Loading catalogs…</p>}
      {listed.value?.problems.map(problem => (
        <p key={problem} role="alert">{problem}</p>
      ))}

      <p>
        <label>
          Extension{' '}
          <select
            style={controlStyle}
            value={group}
            onChange={event => {
              const next = event.target.value;
              setGroup(next);
              // Releases are listed newest first.
              setOfferId(offers.find(o => o.group === next)?.id ?? '');
              setConflict(undefined);
            }}
          >
            <option value="">Select an extension</option>
            {groups.map(item => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>{' '}
        {releases.length > 0 && (
          <label>
            Extension version{' '}
            <select style={controlStyle} value={offerId} onChange={e => { setOfferId(e.target.value); setConflict(undefined); }}>
              {releases.map(release => (
                <option key={release.id} value={release.id}>{release.entry.version}</option>
              ))}
            </select>
          </label>
        )}
      </p>

      {offer && loaded.loading && <p>Loading extension…</p>}
      {offer && loaded.error && !loaded.loading && <p role="alert">{loaded.error.message}</p>}
      {current && (
        <div>
          <p>Add a condition:</p>
          {current.forms.map(form => (
            <p key={`${form.kind}/${form.interfaceType}`}>
              <button type="button" style={controlStyle} onClick={() => addCondition(form)}>
                Add {form.kind} · {form.interfaceType}
              </button>{' '}
              <span style={{ opacity: 0.75 }}>{form.interfaceTypeDescription}</span>
            </p>
          ))}
        </div>
      )}
      {conflict && <p role="alert">{conflict}</p>}

      {conditions.map((condition, index) => (
        <fieldset key={condition.id} style={{ margin: '16px 0', padding: 12 }}>
          <legend>
            Condition {index + 1}: {condition.form.kind} · {condition.form.interfaceType}
          </legend>
          <label>
            Condition name{' '}
            <input style={controlStyle} value={condition.name} onChange={e => change(condition.id, { name: e.target.value })} />
          </label>{' '}
          <label>
            <input type="checkbox" checked={condition.optional} onChange={e => change(condition.id, { optional: e.target.checked })} />{' '}
            Optional
          </label>
          {condition.form.fields.map(field => {
            const inInterface = field.location === 'interface';
            const target = (inInterface ? condition.values.interface ?? {} : condition.values) as Record<string, unknown>;
            return (
              <Field
                key={`${field.location}.${field.name}`}
                field={field}
                value={target[field.name]}
                path={`conditions[${index}].${fieldPath(field.location, field.name)}`}
                errors={errors}
                onChange={next => {
                  touched();
                  // Built from the latest state, as two fields can change before a re-render.
                  setConditions(all =>
                    all.map(c => {
                      if (c.id !== condition.id) return c;
                      const inner = (c.values.interface ?? {}) as Record<string, unknown>;
                      const values = inInterface
                        ? { ...c.values, interface: { ...inner, [field.name]: next } }
                        : { ...c.values, [field.name]: next };
                      return { ...c, values };
                    }),
                  );
                }}
              />
            );
          })}
          <button
            type="button"
            style={controlStyle}
            onClick={() => {
              touched();
              setConditions(all => all.filter(c => c.id !== condition.id));
            }}
          >
            Remove condition {index + 1}
          </button>
        </fieldset>
      ))}

      <button type="button" style={controlStyle} disabled={conditions.length === 0} onClick={generate}>
        Generate YAML
      </button>

      {errors.length > 0 && (
        <ul aria-label="Problems">
          {errors.map(error => (
            <li key={`${error.path} ${error.message}`}>{error.path} {error.message}</li>
          ))}
        </ul>
      )}
      {yaml && (
        <div>
          <p>This profile is not saved anywhere yet. Download it to keep it.</p>
          <a href={`data:application/yaml;charset=utf-8,${encodeURIComponent(yaml)}`} download={`${name.trim() || defaultName}.yaml`}>
            Download YAML
          </a>
          <pre aria-label="Profile YAML" style={{ overflowX: 'auto' }}>{yaml}</pre>
        </div>
      )}
    </div>
  );
};
