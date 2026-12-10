/**
 * Types for loading Runtime Conditions extension definitions from a catalog.
 * Like `src/form`, nothing here depends on Backstage or React, so a CLI or the
 * runtimeconditions.io playground can reuse it.
 */

import type { RuntimeConditionsExtensionDefinition } from '../form/types';

/** The part of a `fetch` response the loader uses, so tests can pass a small fake. */
export interface FetchResponse {
  ok: boolean;
  status: number;
  statusText?: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export type FetchLike = (url: string) => Promise<FetchResponse>;

/** One extension release found in a catalog, before its definition is fetched. */
export interface CatalogEntry {
  /** `<namespace>/<name>/<version>`, e.g. `aws/s3/0.3.0`. Matches an extension ID (see `extensionKey`). */
  key: string;
  namespace: string;
  name: string;
  version: string;
  /** Where the definition file can be downloaded from. */
  url: string;
}

/** An extension together with everything it depends on, ready for `extractConditionForms`. */
export interface ResolvedExtension {
  extension: RuntimeConditionsExtensionDefinition;
  /** The transitive `spec.dependencies` of `extension`, in no particular order. */
  registry: RuntimeConditionsExtensionDefinition[];
}
