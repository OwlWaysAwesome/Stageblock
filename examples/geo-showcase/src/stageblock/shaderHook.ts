import * as THREE from 'three';

export type ShaderCompileHook = (
  shader: THREE.WebGLProgramParametersWithUniforms,
  renderer: THREE.WebGLRenderer,
) => void;

const STAGEBLOCK_HOOKS_USERDATA_KEY = '__stageblockShaderHooks';
const STAGEBLOCK_CACHE_KEY_PREFIX = 'stageblock:';

function normalizeCacheTag(cacheTag: string): string {
  const trimmed = cacheTag.trim();
  if (trimmed.startsWith(STAGEBLOCK_CACHE_KEY_PREFIX)) {
    return trimmed.slice(STAGEBLOCK_CACHE_KEY_PREFIX.length);
  }
  return trimmed;
}

function formatCacheKeySegment(tag: string): string {
  return tag.startsWith(STAGEBLOCK_CACHE_KEY_PREFIX)
    ? tag
    : `${STAGEBLOCK_CACHE_KEY_PREFIX}${tag}`;
}

function getRegisteredHooks(material: THREE.Material): string[] {
  const ud = material.userData as Record<string, unknown> | undefined;
  const hooks = ud?.[STAGEBLOCK_HOOKS_USERDATA_KEY];
  return Array.isArray(hooks) ? (hooks as string[]) : [];
}

/**
 * Safely appends an `onBeforeCompile` shader hook and deterministic
 * `customProgramCacheKey` segment onto any `THREE.Material`.
 *
 * - Deduplicates repeated `cacheTag` registrations via
 *   `material.userData.__stageblockShaderHooks`.
 * - Chains any existing `onBeforeCompile` and `customProgramCacheKey`
 *   (guarding against `THREE.Material.prototype` defaults) so hooks from
 *   `foliage`, `weathering`, `materials`, `terrain`, `sky`, `csm`, or user
 *   code compose safely in any call order.
 * - Prefixes cache key segments with `stageblock:` and sets
 *   `material.needsUpdate = true`.
 */
export function appendShaderHook(
  material: THREE.Material,
  cacheTag: string,
  hook: ShaderCompileHook,
): void {
  const normalizedTag = normalizeCacheTag(cacheTag);
  if (!normalizedTag) {
    throw new Error('[stageblock/shaderHook] cacheTag must be a non-empty string.');
  }

  if (!material.userData || typeof material.userData !== 'object') {
    material.userData = {};
  }

  const ud = material.userData as Record<string, unknown>;
  let registered = Array.isArray(ud[STAGEBLOCK_HOOKS_USERDATA_KEY])
    ? (ud[STAGEBLOCK_HOOKS_USERDATA_KEY] as string[])
    : null;
  if (!registered) {
    registered = [];
    ud[STAGEBLOCK_HOOKS_USERDATA_KEY] = registered;
  }

  if (registered.includes(normalizedTag)) {
    return;
  }
  registered.push(normalizedTag);

  const prevOnBeforeCompile = material.onBeforeCompile;
  const hasCustomPrevCompile =
    typeof prevOnBeforeCompile === 'function' &&
    prevOnBeforeCompile !== THREE.Material.prototype.onBeforeCompile;

  const prevCustomCacheKey = material.customProgramCacheKey;
  const hasCustomPrevKey =
    typeof prevCustomCacheKey === 'function' &&
    prevCustomCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  const boundPrevCacheKey = hasCustomPrevKey ? prevCustomCacheKey.bind(material) : null;

  const keySegment = formatCacheKeySegment(normalizedTag);

  material.customProgramCacheKey = () => {
    const base = boundPrevCacheKey ? boundPrevCacheKey() : '';
    if (!base) return keySegment;
    if (base.split('|').includes(keySegment)) return base;
    return `${base}|${keySegment}`;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (hasCustomPrevCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }
    hook(shader, renderer);
  };

  material.needsUpdate = true;
}

/**
 * Queries whether a material has any Stageblock shader hook installed (when
 * `cacheTag` is omitted) or whether a specific `cacheTag` is registered.
 */
export function hasShaderHook(material: THREE.Material, cacheTag?: string): boolean {
  const registered = getRegisteredHooks(material);

  if (cacheTag !== undefined) {
    const normalizedTag = normalizeCacheTag(cacheTag);
    if (!normalizedTag) return false;
    if (registered.includes(normalizedTag)) {
      return true;
    }

    const keySegment = formatCacheKeySegment(normalizedTag);
    if (
      typeof material.customProgramCacheKey === 'function' &&
      material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
    ) {
      const key = material.customProgramCacheKey();
      if (typeof key === 'string' && key.length > 0) {
        const parts = key.split('|');
        if (parts.includes(keySegment) || parts.includes(normalizedTag)) {
          return true;
        }
      }
    }
    return false;
  }

  if (registered.length > 0) {
    return true;
  }

  if (
    typeof material.customProgramCacheKey === 'function' &&
    material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
  ) {
    const key = material.customProgramCacheKey();
    if (typeof key === 'string') {
      return key.includes('stageblock') || key.includes('sb_');
    }
  }

  return false;
}
