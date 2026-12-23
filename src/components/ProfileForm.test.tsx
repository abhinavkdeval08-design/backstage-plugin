/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { parse, stringify } from 'yaml';
import type { FetchLike } from '../loader/types';
import { ProfileForm } from './ProfileForm';

const CATALOG = 'https://github.com/acme/catalog/tree/main/catalog';

const id = (name: string, version: string) =>
  `https://runtimeconditions.io/extensions/acme/${name}/${version}/runtimeconditions.extension.yaml`;

const extension = (name: string, version: string, properties: object) =>
  stringify({
    apiVersion: 'runtimeconditions.io/v1alpha1',
    kind: 'RuntimeConditionsExtensionDefinition',
    metadata: { id: id(name, version) },
    spec: {
      kinds: [{ name: 'datastore' }],
      interfaceTypes: [{ name: name, targetKind: 'datastore' }],
      schemas: [
        {
          id: `datastore-${name}`,
          appliesToKind: 'datastore',
          appliesToInterfaceType: name,
          schema: {
            type: 'object',
            properties: {
              interface: {
                type: 'object',
                required: ['type', 'access'],
                properties: { type: { const: name }, ...properties },
              },
            },
          },
        },
      ],
    },
  });

const access = { type: 'string', enum: ['read', 'write'] };
const files: Record<string, string> = {
  'acme/sql/releases/1.0.0/runtimeconditions.extension.yaml': extension('sql', '1.0.0', { access }),
  'acme/sql/releases/2.0.0/runtimeconditions.extension.yaml': extension('sql', '2.0.0', {
    access,
    port: { type: 'integer' },
    tables: { type: 'array', items: { type: 'string' } },
    labels: { type: 'object', additionalProperties: { type: 'string' } },
    extra: { type: 'object' },
  }),
};

const fetchFn: FetchLike = async url => {
  const respond = (body: string, ok = true) => ({
    ok,
    status: ok ? 200 : 404,
    text: async () => body,
    json: async () => JSON.parse(body),
  });
  if (url.startsWith('https://api.github.com/')) {
    const tree = Object.keys(files).map(path => ({ path: `catalog/${path}`, type: 'blob' }));
    return respond(JSON.stringify({ tree }));
  }
  const path = url.split('/main/catalog/')[1];
  return respond(files[path] ?? '', path in files);
};

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

async function start() {
  render(
    <ProfileForm
      catalogUrls={[CATALOG]}
      workloadUri="https://github.com/acme/orders"
      defaultName="orders"
      fetchFn={fetchFn}
    />,
  );
  await screen.findByRole('option', { name: 'acme/sql' });
  type('Extension', 'acme/sql');
}

const addCondition = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'Add datastore · sql' }));

const output = () => parse(screen.getByLabelText('Profile YAML').textContent!);

afterEach(cleanup);

it('selects the newest version first and lets the user pick another', async () => {
  await start();
  const versions = screen.getByLabelText('Extension version') as HTMLSelectElement;
  expect(Array.from(versions.options, o => o.text)).toEqual(['2.0.0', '1.0.0']);
  expect(versions.selectedOptions[0].text).toBe('2.0.0');
});

it('generates a profile from the generated fields', async () => {
  await start();
  await addCondition();
  type('Workload version', 'v1.2.3');
  type('Condition name', 'orders-db');
  type(/^access/, 'read');
  type(/^port/, '5432');
  click('Add to tables');
  type(/^tables 1/, 'orders');
  click('Add to tables');
  type(/^tables 2/, 'refunds');
  click('Remove tables 1');
  click('Add labels entry');
  type('labels key 1', 'team');
  type(/^labels value 1/, 'payments');
  type(/^extra/, 'pool: 5');
  click('Generate YAML');

  expect(output()).toEqual({
    apiVersion: 'runtimeconditions.io/v1alpha1',
    kind: 'RuntimeConditionsProfile',
    metadata: { name: 'orders' },
    workload: { uri: 'https://github.com/acme/orders', version: 'v1.2.3' },
    extensions: [id('sql', '2.0.0')],
    conditions: [
      {
        name: 'orders-db',
        kind: 'datastore',
        interface: {
          type: 'sql',
          access: 'read',
          port: 5432,
          tables: ['refunds'],
          labels: { team: 'payments' },
          extra: { pool: 5 },
        },
      },
    ],
  });
});

it('leaves a blank list row out of the profile', async () => {
  await start();
  await addCondition();
  type(/^access/, 'read');
  click('Add to tables');
  click('Add to tables');
  type(/^tables 2/, 'orders');
  click('Generate YAML');

  expect(output().conditions[0].interface.tables).toEqual(['orders']);
});

it('lists problems, and drops the YAML once the form changes', async () => {
  await start();
  await addCondition();
  click('Generate YAML');
  expect(screen.getByRole('list', { name: 'Problems' }).textContent).toContain(
    'conditions[0].interface.access is required',
  );

  type(/^access/, 'write');
  click('Generate YAML');
  expect(screen.getByLabelText('Profile YAML')).toBeTruthy();
  type(/^port/, '1');
  expect(screen.queryByLabelText('Profile YAML')).toBeNull();
});

it('reports broken YAML, a repeated key and a bad profile name instead of dropping them', async () => {
  await start();
  await addCondition();
  type(/^access/, 'read');
  type('Profile name', 'My Orders');
  type(/^extra/, '{');
  click('Add labels entry');
  type('labels key 1', 'team');
  type(/^labels value 1/, 'a');
  click('Add labels entry');
  type('labels key 2', 'team');
  type(/^labels value 2/, 'b');
  click('Generate YAML');

  const problems = screen.getByRole('list', { name: 'Problems' }).textContent;
  expect(problems).toContain('metadata.name may only use');
  expect(problems).toContain('interface.extra is not valid YAML');
  expect(problems).toContain('repeats a key');
  expect(screen.queryByLabelText('Profile YAML')).toBeNull();
});

it('does not mix two versions of an extension', async () => {
  await start();
  await addCondition();
  const versions = screen.getByLabelText('Extension version') as HTMLSelectElement;
  fireEvent.change(versions, { target: { value: versions.options[1].value } });
  // The fields of version 1.0.0 are loaded once the button is back.
  await addCondition();
  expect(screen.getByRole('alert').textContent).toContain('two versions of one extension');
  expect(screen.queryByText(/^Condition 2:/)).toBeNull();
});

it('says why a catalog could not be read', async () => {
  render(
    <ProfileForm
      catalogUrls={[CATALOG]}
      workloadUri="u"
      defaultName="n"
      fetchFn={async () => ({ ok: false, status: 403, text: async () => '', json: async () => ({}) })}
    />,
  );
  expect((await screen.findByRole('alert')).textContent).toContain('rate limiting');
});
