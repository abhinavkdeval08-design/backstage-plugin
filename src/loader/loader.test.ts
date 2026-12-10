import { stringify } from 'yaml';
import { extractConditionForms } from '../form/catalog';
import type { RuntimeConditionsExtensionDefinition } from '../form/types';
import { readCatalogUrls, type ConfigLike } from './config';
import { ExtensionCatalog, extensionKey } from './extensionCatalog';
import { parseGithubCatalogUrl } from './github';
import type { FetchLike } from './types';

const ID_BASE = 'https://runtimeconditions.io/extensions/rc/common-integrations/v1alpha1/runtimeconditions.extension.yaml';
const ID_CONFIG = 'https://runtimeconditions.io/extensions/rc/env-configuration/v1alpha1/runtimeconditions.extension.yaml';
const ID_S3 = 'https://runtimeconditions.io/extensions/aws/s3/0.1.0/runtimeconditions.extension.yaml';
const ID_OUTSIDE = 'https://example.com/extensions/acme/widgets/1.0.0/runtimeconditions.extension.yaml';

const definition = (
  id: string,
  spec: Partial<RuntimeConditionsExtensionDefinition['spec']> = {},
): RuntimeConditionsExtensionDefinition => ({
  apiVersion: 'runtimeconditions.io/v1alpha1',
  kind: 'RuntimeConditionsExtensionDefinition',
  metadata: { id, version: 'x' },
  spec: {
    kinds: [{ name: 'database' }],
    interfaceTypes: [{ name: 'sql', targetKind: 'database' }],
    schemas: [
      {
        id: 'database-sql',
        appliesToKind: 'database',
        appliesToInterfaceType: 'sql',
        schema: {
          type: 'object',
          required: ['kind', 'interface'],
          properties: {
            kind: { const: 'database' },
            interface: {
              type: 'object',
              properties: { type: { const: 'sql' }, host: { type: 'string' } },
            },
          },
        },
      },
    ],
    ...spec,
  },
});

const base = definition(ID_BASE);
const additive = definition(ID_CONFIG, {
  kinds: undefined,
  interfaceTypes: undefined,
  dependencies: [ID_BASE],
  conditionFields: [{ name: 'configuration', appliesToKinds: ['database'] }],
  schemas: [
    {
      id: 'configuration-shape',
      schema: {
        type: 'object',
        properties: { configuration: { type: 'object', properties: { env: { type: 'array' } } } },
      },
    },
  ],
});

const TREE_URL = 'https://api.github.com/repos/acme/extensions/git/trees/main?recursive=1';
const RAW = 'https://raw.githubusercontent.com/acme/extensions/main/catalog';
const CATALOG_URL = 'https://github.com/acme/extensions/tree/main/catalog';

const treePaths = [
  'README.md',
  'bindings/go/main.go',
  'catalog/rc/common-integrations/README.md',
  'catalog/rc/common-integrations/common-integrations-v1alpha1.yaml',
  'catalog/rc/env-configuration/env-configuration-v1alpha1.yaml',
  'catalog/aws/s3/releases/0.1.0/runtimeconditions.extension.yaml',
  'catalog/aws/s3/releases/0.10.0/runtimeconditions.extension.yaml',
  'catalog/aws/s3/releases/0.2.0/runtimeconditions.extension.yaml',
  // Files that are not extension definitions:
  'catalog/aws/s3/aws-model.yaml',
  'catalog/aws/s3/examples/put-object-profile.yaml',
  'catalog/aws/s3/tests/test.yaml',
  'catalog/rc/common-integrations/go/runtimeconditions.bindings.yaml',
];

interface Fake {
  fetch: FetchLike;
  calls: string[];
}

/** A fetch that serves `files` (url -> body) and the catalog's file list. */
function fakeFetch(files: Record<string, string>, tree = treePaths): Fake {
  const calls: string[] = [];
  const respond = (status: number, body: string) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  });
  const fetchFn: FetchLike = async url => {
    calls.push(url);
    if (url === TREE_URL) {
      return respond(200, JSON.stringify({ tree: tree.map(path => ({ path, type: 'blob' })) }));
    }
    return url in files ? respond(200, files[url]) : respond(404, 'not found');
  };
  return { fetch: fetchFn, calls };
}

const files = {
  [`${RAW}/rc/common-integrations/common-integrations-v1alpha1.yaml`]: stringify(base),
  [`${RAW}/rc/env-configuration/env-configuration-v1alpha1.yaml`]: stringify(additive),
  [`${RAW}/aws/s3/releases/0.1.0/runtimeconditions.extension.yaml`]: stringify(definition(ID_S3)),
};

describe('parseGithubCatalogUrl', () => {
  it('reads owner, repo, ref and path from a tree URL', () => {
    expect(parseGithubCatalogUrl('https://github.com/runtimeconditions/extensions/tree/main/catalog/')).toEqual({
      owner: 'runtimeconditions',
      repo: 'extensions',
      ref: 'main',
      path: 'catalog',
    });
    expect(parseGithubCatalogUrl('https://github.com/o/r/tree/v1.0')).toMatchObject({ ref: 'v1.0', path: '' });
  });

  it('rejects URLs that are not a GitHub directory', () => {
    expect(() => parseGithubCatalogUrl('not a url')).toThrow('not a valid URL');
    expect(() => parseGithubCatalogUrl('https://github.com/o/r')).toThrow('must look like');
    expect(() => parseGithubCatalogUrl('https://gitlab.com/o/r/tree/main/x')).toThrow('must look like');
    expect(() => parseGithubCatalogUrl('http://github.com/o/r/tree/main/x')).toThrow('must look like');
    expect(() => parseGithubCatalogUrl('https://github.com/o/r/blob/main/x.yaml')).toThrow('must look like');
  });
});

describe('extensionKey', () => {
  it('turns an extension ID into namespace/name/version', () => {
    expect(extensionKey(ID_S3)).toBe('aws/s3/0.1.0');
    expect(extensionKey(ID_BASE)).toBe('rc/common-integrations/v1alpha1');
  });

  it('looks providerless IDs up under rc, and ignores IDs of another shape', () => {
    expect(
      extensionKey('https://runtimeconditions.io/extensions/source-control/0.1.0/runtimeconditions.extension.yaml'),
    ).toBe('rc/source-control/0.1.0');
    expect(extensionKey('https://runtimeconditions.io/aws/aws-s3:0.1.0')).toBeUndefined();
    expect(extensionKey('urn:something')).toBeUndefined();
  });
});

describe('ExtensionCatalog.list', () => {
  it('finds release files and flat files, newest version first, and skips everything else', async () => {
    const { fetch: fetchFn } = fakeFetch(files);
    const entries = await ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn).list();

    expect(entries.map(e => e.key)).toEqual([
      'aws/s3/0.10.0',
      'aws/s3/0.2.0',
      'aws/s3/0.1.0',
      'rc/common-integrations/v1alpha1',
      'rc/env-configuration/v1alpha1',
    ]);
    expect(entries[0]).toMatchObject({ namespace: 'aws', name: 's3', version: '0.10.0' });
    expect(entries[0].url).toBe(`${RAW}/aws/s3/releases/0.10.0/runtimeconditions.extension.yaml`);
  });

  it('puts a release before its pre-releases and sorts with or without a v prefix', async () => {
    const release = (v: string) => `catalog/aws/s3/releases/${v}/runtimeconditions.extension.yaml`;
    const { fetch: fetchFn } = fakeFetch({}, [
      release('0.2.0-alpha.1'),
      release('0.2.0'),
      release('0.10.0'),
      release('v1.0.0'),
      release('v0.9.0'),
    ]);
    const entries = await ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn).list();
    expect(entries.map(e => e.version)).toEqual(['v1.0.0', '0.10.0', 'v0.9.0', '0.2.0', '0.2.0-alpha.1']);
  });

  it('does not take a helper file next to a flat release for another release', async () => {
    const { fetch: fetchFn } = fakeFetch({}, [
      'catalog/rc/env-configuration/env-configuration-v1alpha2.yaml',
      'catalog/rc/env-configuration/env-configuration-example.yaml',
      'catalog/rc/env-configuration/env-configuration-notes.yaml',
    ]);
    const entries = await ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn).list();
    expect(entries.map(e => e.key)).toEqual(['rc/env-configuration/v1alpha2']);
  });

  it('asks GitHub once, and tries again after a failure', async () => {
    const fake = fakeFetch(files);
    const catalog = ExtensionCatalog.fromUrl(CATALOG_URL, fake.fetch);
    await catalog.list();
    await catalog.list();
    expect(fake.calls.filter(url => url === TREE_URL)).toHaveLength(1);

    let failing = true;
    const flaky: FetchLike = url => {
      if (failing) {
        failing = false;
        return Promise.resolve({ ok: false, status: 403, text: async () => '', json: async () => ({}) });
      }
      return fake.fetch(url);
    };
    const retried = ExtensionCatalog.fromUrl(CATALOG_URL, flaky);
    await expect(retried.list()).rejects.toThrow('HTTP 403 (GitHub may be rate limiting this address)');
    await expect(retried.list()).resolves.toHaveLength(5);
  });

  it('reports a file list too large for GitHub to return', async () => {
    const truncated: FetchLike = async () => ({
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => ({ tree: [], truncated: true }),
    });
    await expect(ExtensionCatalog.fromUrl(CATALOG_URL, truncated).list()).rejects.toThrow('too large');
  });
});

describe('ExtensionCatalog.resolve', () => {
  it('loads an extension with its dependencies, ready for extractConditionForms', async () => {
    const { fetch: fetchFn } = fakeFetch(files);
    const { extension, registry } = await ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn).resolve(ID_CONFIG);

    expect(extension.metadata.id).toBe(ID_CONFIG);
    expect(registry.map(d => d.metadata.id)).toEqual([ID_BASE]);

    const forms = extractConditionForms(extension, registry);
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatchObject({ kind: 'database', interfaceType: 'sql' });
    expect(forms[0].appliedExtensionIds).toEqual([ID_BASE, ID_CONFIG]);
    expect(forms[0].fields.some(f => f.name === 'configuration')).toBe(true);
  });

  it('accepts a catalog entry too, and downloads each file once', async () => {
    const fake = fakeFetch(files);
    const catalog = ExtensionCatalog.fromUrl(CATALOG_URL, fake.fetch);
    const entry = (await catalog.list()).find(e => e.key === 'rc/env-configuration/v1alpha1')!;
    await catalog.resolve(entry);
    await catalog.resolve(ID_CONFIG);
    expect(fake.calls.filter(url => url.endsWith('common-integrations-v1alpha1.yaml'))).toHaveLength(1);
  });

  it('downloads a dependency that is not in the catalog from its own https URL', async () => {
    const outside = definition(ID_OUTSIDE);
    const dependent = definition(ID_CONFIG, { dependencies: [ID_OUTSIDE] });
    const fake = fakeFetch({
      ...files,
      [`${RAW}/rc/env-configuration/env-configuration-v1alpha1.yaml`]: stringify(dependent),
      [ID_OUTSIDE]: stringify(outside),
    });
    const { registry } = await ExtensionCatalog.fromUrl(CATALOG_URL, fake.fetch).resolve(ID_CONFIG);
    expect(registry.map(d => d.metadata.id)).toEqual([ID_OUTSIDE]);
  });

  it('says which dependency is missing and who needs it', async () => {
    const dependent = definition(ID_CONFIG, { dependencies: [ID_OUTSIDE] });
    const { fetch: fetchFn } = fakeFetch({
      ...files,
      [`${RAW}/rc/env-configuration/env-configuration-v1alpha1.yaml`]: stringify(dependent),
    });
    await expect(ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn).resolve(ID_CONFIG)).rejects.toThrow(
      `Could not load "${ID_OUTSIDE}", required by "${ID_CONFIG}"`,
    );
  });

  it('rejects a file whose ID is not the one asked for, and files that are not extensions', async () => {
    const { fetch: wrongId } = fakeFetch({
      ...files,
      [`${RAW}/aws/s3/releases/0.1.0/runtimeconditions.extension.yaml`]: stringify(definition(ID_BASE)),
      [ID_S3]: stringify(definition(ID_BASE)),
    });
    await expect(ExtensionCatalog.fromUrl(CATALOG_URL, wrongId).loadById(ID_S3)).rejects.toThrow(
      `Expected extension "${ID_S3}" but found "${ID_BASE}"`,
    );

    const { fetch: notAnExtension } = fakeFetch({
      ...files,
      [`${RAW}/aws/s3/releases/0.1.0/runtimeconditions.extension.yaml`]: 'kind: Something\n',
    });
    await expect(ExtensionCatalog.fromUrl(CATALOG_URL, notAnExtension).loadById(ID_S3)).rejects.toThrow(
      'is not a valid extension definition',
    );
  });

  it('downloads an ID that has a catalog release\'s path but another host', async () => {
    const sameWords = 'https://example.com/extensions/aws/s3/0.1.0/runtimeconditions.extension.yaml';
    const { fetch: fetchFn } = fakeFetch({ ...files, [sameWords]: stringify(definition(sameWords)) });
    const catalog = ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn);
    expect((await catalog.loadById(sameWords)).metadata.id).toBe(sameWords);
    expect((await catalog.loadById(ID_S3)).metadata.id).toBe(ID_S3);
  });

  it('still loads an extension by its own URL when the catalog cannot be listed', async () => {
    const fake = fakeFetch({ [ID_OUTSIDE]: stringify(definition(ID_OUTSIDE)) });
    const rateLimited: FetchLike = url =>
      url === TREE_URL
        ? Promise.resolve({ ok: false, status: 403, text: async () => '', json: async () => ({}) })
        : fake.fetch(url);
    const catalog = ExtensionCatalog.fromUrl(CATALOG_URL, rateLimited);
    expect((await catalog.loadById(ID_OUTSIDE)).metadata.id).toBe(ID_OUTSIDE);
    // An ID that is only in the catalog reports both problems.
    await expect(catalog.loadById(ID_S3)).rejects.toThrow('the catalog could not be used: Could not list');
  });

  it('does not loop on a dependency cycle', async () => {
    const a = definition(ID_BASE, { dependencies: [ID_CONFIG] });
    const b = definition(ID_CONFIG, { dependencies: [ID_BASE] });
    const { fetch: fetchFn } = fakeFetch({
      [`${RAW}/rc/common-integrations/common-integrations-v1alpha1.yaml`]: stringify(a),
      [`${RAW}/rc/env-configuration/env-configuration-v1alpha1.yaml`]: stringify(b),
    });
    const { registry } = await ExtensionCatalog.fromUrl(CATALOG_URL, fetchFn).resolve(ID_BASE);
    expect(registry.map(d => d.metadata.id)).toEqual([ID_CONFIG]);
  });
});

describe('readCatalogUrls', () => {
  const configOf = (urls?: string[]): ConfigLike => {
    const entry = (url: string): ConfigLike => ({
      getString: () => url,
      getOptionalConfigArray: () => undefined,
    });
    return {
      getString: () => '',
      getOptionalConfigArray: key =>
        key === 'runtimeConditions.catalogs' ? urls?.map(entry) : undefined,
    };
  };

  it('trims the URLs it returns', () => {
    expect(readCatalogUrls(configOf([`  ${CATALOG_URL}\n`]))).toEqual([CATALOG_URL]);
  });

  it('returns the configured catalog URLs in order, and nothing when none are set', () => {
    expect(readCatalogUrls(configOf([CATALOG_URL, 'https://github.com/o/r/tree/main']))).toEqual([
      CATALOG_URL,
      'https://github.com/o/r/tree/main',
    ]);
    expect(readCatalogUrls(configOf())).toEqual([]);
  });

  it('fails at startup on a URL that cannot work', () => {
    expect(() => readCatalogUrls(configOf(['https://example.com/catalog']))).toThrow('must look like');
  });
});
