import { polyhavenAdapter } from '../polyhaven.js';
import {
  FETCH_SOURCES,
  type AssetType,
  type FetchResult,
  type FetchSource,
} from '../types.js';
import { ambientcgAdapter } from './ambientcg.js';
import { eztreeAdapter } from './eztree.js';
import { sketchfabAdapter } from './sketchfab.js';
import { smithsonianAdapter } from './smithsonian.js';
import type {
  AssetFetcherAdapter,
  ExternalFetchOptions,
  FetcherCandidate,
  FetcherSearchOptions,
  FetcherSearchResult,
} from './types.js';

export type {
  AssetFetcherAdapter,
  ExternalFetchOptions,
  FetcherCandidate,
  FetcherSearchOptions,
  FetcherSearchResult,
  FetchSource,
};

export {
  polyhavenAdapter,
  ambientcgAdapter,
  sketchfabAdapter,
  smithsonianAdapter,
  eztreeAdapter,
};

const adapterRegistry = new Map<FetchSource, AssetFetcherAdapter>([
  ['polyhaven', polyhavenAdapter],
  ['ambientcg', ambientcgAdapter],
  ['sketchfab', sketchfabAdapter],
  ['smithsonian', smithsonianAdapter],
  ['eztree', eztreeAdapter],
]);

export function registerFetcherAdapter(adapter: AssetFetcherAdapter): void {
  adapterRegistry.set(adapter.source, adapter);
}

export function getFetcherAdapter(source: FetchSource): AssetFetcherAdapter {
  const adapter = adapterRegistry.get(source);
  if (!adapter) {
    throw new Error(
      `Unknown fetch source "${source}". Registered sources: ${Array.from(adapterRegistry.keys()).join(', ')}`,
    );
  }
  return adapter;
}

export function listFetcherSources(): FetchSource[] {
  return Array.from(adapterRegistry.keys());
}

export function parseFetchSource(raw?: string): FetchSource {
  if (!raw || !raw.trim()) return 'polyhaven';
  const norm = raw.trim().toLowerCase();
  if (adapterRegistry.has(norm as FetchSource)) {
    return norm as FetchSource;
  }
  const known = Array.from(
    new Set([...FETCH_SOURCES, ...adapterRegistry.keys()]),
  ).join(', ');
  throw new Error(`Invalid --source "${raw}". Expected one of: ${known}`);
}

function assertAdapterSupportsType(
  adapter: AssetFetcherAdapter,
  type: AssetType,
): void {
  if (!adapter.supportedTypes.includes(type)) {
    const allowed = adapter.supportedTypes.map((t) => `--type ${t}`).join(' or ');
    throw new Error(
      `Source "${adapter.source}" does not support --type ${type}; pass ${allowed}.`,
    );
  }
}

export async function searchAssets(
  options: FetcherSearchOptions & { source?: FetchSource },
): Promise<FetcherSearchResult> {
  const source = options.source ?? 'polyhaven';
  const adapter = getFetcherAdapter(source);
  assertAdapterSupportsType(adapter, options.type);
  adapter.validateCredentials?.(options.env ?? process.env, 'search');
  return adapter.search(options);
}

export async function fetchExternalAsset(
  options: ExternalFetchOptions,
): Promise<FetchResult> {
  const source = options.source ?? 'polyhaven';
  const adapter = getFetcherAdapter(source);
  assertAdapterSupportsType(adapter, options.type);
  adapter.validateCredentials?.(options.env ?? process.env, 'download');
  return adapter.fetch(options);
}
