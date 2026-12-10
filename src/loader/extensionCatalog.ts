import { parse } from 'yaml';
import { getExtensionDependencyIds, parseExtensionDefinition } from '../form/catalog';
import type { RuntimeConditionsExtensionDefinition } from '../form/types';
import {
  GithubLocation,
  listGithubFiles,
  parseGithubCatalogUrl,
  rawFileUrl,
} from './github';
import type { CatalogEntry, FetchLike, ResolvedExtension } from './types';

const defaultFetch: FetchLike = url => fetch(url);

// <namespace>/<name>/releases/<version>/runtimeconditions.extension.yaml
const RELEASE_FILE = /^([^/]+)\/([^/]+)\/releases\/([^/]+)\/runtimeconditions\.extension\.yaml$/;
// <namespace>/<name>/<name>-<version>.yaml, the layout of env-configuration and common-integrations.
// The version must look like one (v1alpha4, 0.2.0), so a helper such as s3-example.yaml is not taken for a release.
const FLAT_FILE = /^([^/]+)\/([^/]+)\/\2-(v\d[^/]*|\d+\.\d+\.\d+[^/]*)\.yaml$/;

/**
 * The part of an extension ID that identifies a release: `<namespace>/<name>/<version>`.
 * For `https://runtimeconditions.io/extensions/aws/s3/0.3.0/runtimeconditions.extension.yaml`
 * that is `aws/s3/0.3.0`. An ID without a provider (`.../extensions/<service>/<version>/...`)
 * is looked up under `rc`, as the extension release contract says. Returns `undefined` for an
 * ID that does not follow the HTTPS lookup form.
 */
export function extensionKey(id: string): string | undefined {
  let url: URL;
  try {
    url = new URL(id);
  } catch {
    return undefined;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const at = segments.indexOf('extensions');
  if (at === -1) return undefined;
  const rest = segments.slice(at + 1);
  if (rest[rest.length - 1]?.endsWith('.yaml')) rest.pop();
  if (rest.length === 2) rest.unshift('rc');
  return rest.length === 3 ? rest.join('/') : undefined;
}

const numeric = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Orders versions such as 0.10.0, 0.2.0-rc.1 and v1alpha4. A pre-release is older than its release. */
function compareVersions(a: string, b: string): number {
  const [aMain, ...aPre] = a.replace(/^v/, '').split('-');
  const [bMain, ...bPre] = b.replace(/^v/, '').split('-');
  const byMain = numeric(aMain, bMain);
  if (byMain !== 0) return byMain;
  if (aPre.length === 0 || bPre.length === 0) return bPre.length - aPre.length;
  return numeric(aPre.join('-'), bPre.join('-'));
}

function compareEntries(a: CatalogEntry, b: CatalogEntry): number {
  return (
    a.namespace.localeCompare(b.namespace) ||
    a.name.localeCompare(b.name) ||
    // Newest version first.
    compareVersions(b.version, a.version)
  );
}

/**
 * An extension catalog hosted in a GitHub repository, such as
 * https://github.com/runtimeconditions/extensions/tree/main/catalog. It finds the extension
 * releases in it, downloads their definitions and resolves `spec.dependencies`.
 */
export class ExtensionCatalog {
  private entries?: Promise<CatalogEntry[]>;
  private readonly definitions = new Map<string, Promise<RuntimeConditionsExtensionDefinition>>();

  constructor(
    private readonly location: GithubLocation,
    private readonly fetchFn: FetchLike = defaultFetch,
  ) {}

  static fromUrl(url: string, fetchFn?: FetchLike): ExtensionCatalog {
    return new ExtensionCatalog(parseGithubCatalogUrl(url), fetchFn);
  }

  /** Every extension release in the catalog, by namespace and name, newest version first. */
  list(): Promise<CatalogEntry[]> {
    if (!this.entries) {
      this.entries = this.findEntries().catch(error => {
        // Do not keep a failure (a rate limit, say), so the next call tries again.
        this.entries = undefined;
        throw error;
      });
    }
    return this.entries;
  }

  private async findEntries(): Promise<CatalogEntry[]> {
    const files = await listGithubFiles(this.location, this.fetchFn);
    const entries: CatalogEntry[] = [];
    for (const file of files) {
      const match = RELEASE_FILE.exec(file) ?? FLAT_FILE.exec(file);
      if (!match) continue;
      const [, namespace, name, version] = match;
      const repoPath = [this.location.path, file].filter(Boolean).join('/');
      entries.push({
        key: `${namespace}/${name}/${version}`,
        namespace,
        name,
        version,
        url: rawFileUrl(this.location, repoPath),
      });
    }
    return entries.sort(compareEntries);
  }

  /** Downloads and validates the definition of a catalog entry. */
  load(entry: CatalogEntry): Promise<RuntimeConditionsExtensionDefinition> {
    return this.fetchDefinition(entry.url);
  }

  private fetchDefinition(url: string): Promise<RuntimeConditionsExtensionDefinition> {
    let pending = this.definitions.get(url);
    if (!pending) {
      pending = this.download(url).catch(error => {
        this.definitions.delete(url);
        throw error;
      });
      this.definitions.set(url, pending);
    }
    return pending;
  }

  private async download(url: string): Promise<RuntimeConditionsExtensionDefinition> {
    const response = await this.fetchFn(url);
    if (!response.ok) {
      throw new Error(`Could not download ${url}: HTTP ${response.status}`);
    }
    try {
      return parseExtensionDefinition(parse(await response.text()));
    } catch (error) {
      throw new Error(`${url} is not a valid extension definition: ${(error as Error).message}`);
    }
  }

  /**
   * Loads the extension with this ID (`metadata.id`). It is taken from the catalog when the
   * catalog has that exact ID, and otherwise downloaded from the ID itself, which is how
   * extensions outside the catalog are looked up. That also covers an ID with the same path
   * as a catalog release on another host, and a catalog that cannot be listed right now
   * (GitHub rate limits, say). Throws when the definition found does not carry the ID that
   * was asked for.
   */
  async loadById(id: string): Promise<RuntimeConditionsExtensionDefinition> {
    const key = extensionKey(id);
    let catalogProblem: string | undefined;
    if (key) {
      try {
        const entry = (await this.list()).find(item => item.key === key);
        if (entry) {
          const definition = await this.load(entry);
          if (definition.metadata.id === id) return definition;
        }
      } catch (error) {
        catalogProblem = (error as Error).message;
      }
    }

    if (!/^https:\/\//.test(id)) {
      throw new Error(`Extension "${id}" is not in the catalog and is not an https URL`);
    }
    let definition: RuntimeConditionsExtensionDefinition;
    try {
      definition = await this.fetchDefinition(id);
    } catch (error) {
      const why = (error as Error).message;
      throw new Error(catalogProblem ? `${why} (the catalog could not be used: ${catalogProblem})` : why);
    }
    if (definition.metadata.id !== id) {
      throw new Error(`Expected extension "${id}" but found "${definition.metadata.id}"`);
    }
    return definition;
  }

  /**
   * Loads an extension and everything it depends on, so the result can go straight to
   * `extractConditionForms(extension, registry)`.
   */
  async resolve(target: CatalogEntry | string): Promise<ResolvedExtension> {
    const extension =
      typeof target === 'string' ? await this.loadById(target) : await this.load(target);

    const registry: RuntimeConditionsExtensionDefinition[] = [];
    const seen = new Set([extension.metadata.id]);
    const queue = [extension];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const depId of getExtensionDependencyIds(current)) {
        if (seen.has(depId)) continue;
        seen.add(depId);
        let dependency: RuntimeConditionsExtensionDefinition;
        try {
          dependency = await this.loadById(depId);
        } catch (error) {
          throw new Error(
            `Could not load "${depId}", required by "${current.metadata.id}": ${(error as Error).message}`,
          );
        }
        registry.push(dependency);
        queue.push(dependency);
      }
    }
    return { extension, registry };
  }
}
