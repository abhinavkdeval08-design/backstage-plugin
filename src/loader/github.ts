import type { FetchLike } from './types';

/** A directory in a GitHub repository, e.g. `runtimeconditions/extensions` at `main`, path `catalog`. */
export interface GithubLocation {
  owner: string;
  repo: string;
  ref: string;
  /** No leading or trailing slash; empty for the repository root. */
  path: string;
}

/**
 * Parses `https://github.com/<owner>/<repo>/tree/<ref>/<path>`. The ref must be a single path
 * segment (a branch like `main` or a tag), because a URL alone cannot tell where a ref with
 * slashes ends and the path begins.
 */
export function parseGithubCatalogUrl(url: string): GithubLocation {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error(`Catalog URL "${url}" is not a valid URL`);
  }
  const segments = parsed.pathname.split('/').filter(Boolean);
  const [owner, repo, kind, ref, ...rest] = segments;
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com' || !owner || !repo || kind !== 'tree' || !ref) {
    throw new Error(
      `Catalog URL "${url}" must look like https://github.com/<owner>/<repo>/tree/<branch>/<path>`,
    );
  }
  return { owner, repo, ref: decodeURIComponent(ref), path: rest.map(decodeURIComponent).join('/') };
}

export function rawFileUrl(location: GithubLocation, repoPath: string): string {
  const { owner, repo, ref } = location;
  return `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${repoPath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}

/**
 * Lists the files under `location.path`, as paths relative to it. This is one request to the
 * Git trees API. Unauthenticated requests are rate limited by GitHub (60 an hour per IP).
 */
export async function listGithubFiles(
  location: GithubLocation,
  fetchFn: FetchLike,
): Promise<string[]> {
  const { owner, repo, ref, path } = location;
  const url = `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
  const response = await fetchFn(url);
  if (!response.ok) {
    const hint =
      response.status === 403 || response.status === 429
        ? ' (GitHub may be rate limiting this address)'
        : '';
    throw new Error(`Could not list ${owner}/${repo}@${ref}: HTTP ${response.status}${hint}`);
  }
  const body = (await response.json()) as {
    tree?: { path: string; type: string }[];
    truncated?: boolean;
  };
  if (!Array.isArray(body.tree)) {
    throw new Error(`Unexpected response when listing ${owner}/${repo}@${ref}`);
  }
  if (body.truncated) {
    throw new Error(`The file list of ${owner}/${repo}@${ref} is too large for GitHub to return in full`);
  }
  const prefix = path ? `${path}/` : '';
  return body.tree
    .filter(item => item.type === 'blob' && item.path.startsWith(prefix))
    .map(item => item.path.slice(prefix.length));
}
