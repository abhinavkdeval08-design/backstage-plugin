import { parseGithubCatalogUrl } from './github';

/** The part of Backstage's `Config` that is read here, so this file needs no Backstage import. */
export interface ConfigLike {
  getString(key: string): string;
  getOptionalConfigArray(key: string): ConfigLike[] | undefined;
}

/** The public catalog, for admins who want it. Nothing is configured by default. */
export const PUBLIC_CATALOG_URL = 'https://github.com/runtimeconditions/extensions/tree/main/catalog';

/**
 * Reads the catalogs an admin set up in `app-config.yaml`:
 *
 * ```yaml
 * runtimeConditions:
 *   catalogs:
 *     - url: https://github.com/runtimeconditions/extensions/tree/main/catalog
 * ```
 *
 * Returns the URLs in order. Throws on a URL that is not a GitHub directory URL, so a typo
 * shows up when the app starts and not when someone opens the form.
 */
export function readCatalogUrls(config: ConfigLike): string[] {
  const entries = config.getOptionalConfigArray('runtimeConditions.catalogs') ?? [];
  return entries.map(entry => {
    const url = entry.getString('url').trim();
    parseGithubCatalogUrl(url);
    return url;
  });
}
