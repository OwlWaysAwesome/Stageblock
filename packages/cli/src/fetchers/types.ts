import type { FetchOptions } from '../polyhaven.js';
import type {
  AssetTextureFormat,
  AssetType,
  FetchResult,
  FetchSource,
  FetcherCandidate,
  FetcherSearchResult,
  Ktx2Codec,
  QualityProfile,
} from '../types.js';

export type {
  FetchSource,
  FetcherCandidate,
  FetcherSearchResult,
};

export interface FetcherSearchOptions {
  query: string;
  type: AssetType;
  limit?: number;
  timeoutMs?: number;
  cacheDir?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export interface ExternalFetchOptions extends FetchOptions {
  source?: FetchSource;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  profile?: QualityProfile;
  format?: AssetTextureFormat;
  ktx2?: boolean;
  codec?: Ktx2Codec;
  /** Optional custom output slug/name (supported by eztree & generators). */
  name?: string;
  /** Optional deterministic RNG seed for procedural sources such as eztree. */
  seed?: number;
}

export interface AssetFetcherAdapter {
  readonly source: FetchSource;
  readonly supportedTypes: readonly AssetType[];
  readonly requiredEnvVars: readonly string[];
  validateCredentials?(env: NodeJS.ProcessEnv, op: 'search' | 'download'): void;
  search(options: FetcherSearchOptions): Promise<FetcherSearchResult>;
  fetch(options: ExternalFetchOptions): Promise<FetchResult>;
}
