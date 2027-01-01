export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set([
  'json',
  'all',
  'fetch',
  'install-skill',
  'largest-mesh',
  'unlock-border',
  'no-tile',
  'auto-height',
  'preserve-origin',
  'flip-y',
  'force',
  'no-skill',
  'blank',
  'no-starter-meshes',
  'keep-raw',
  'search-only',
  'delight',
  'estimate-normals',
  'decal',
  'ktx2',
  'no-mipmaps',
  'normal',
  'linear',
  'write',
  'no-write',
  'update-golden',
  'dry-run',
  'fix',
  'no-cache',
  'no-build',
  'no-auto-zoom-defects',
  'reuse-session',
  'add-missing',
  'compress',
  'motion-strip',
  'motion',
  'contact-sheet',
  'history',
  'studio',
  'strict-visual',
  'force-golden',
  'help',
  'h',
  'version',
  'v',
]);

const NEGATIVE_NUMBER_LITERAL_RE = /^(?:-(?:\d+(?:\.\d+)?|\.\d+))$/;

function isMissingFlagValue(next: string | undefined): boolean {
  if (next === undefined) return true;
  if (!next.startsWith('-')) return false;
  return !NEGATIVE_NUMBER_LITERAL_RE.test(next);
}

export function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        flags[key] = val;
      } else {
        const key = arg.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true;
        } else {
          const next = argv[i + 1];
          if (isMissingFlagValue(next)) {
            throw new Error(`Flag --${key} requires a value`);
          }
          flags[key] = next!;
          i++;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const key = arg.slice(1);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else {
        const next = argv[i + 1];
        if (isMissingFlagValue(next)) {
          throw new Error(`Flag -${key} requires a value`);
        }
        flags[key] = next!;
        i++;
      }
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

export function getStringFlag(
  flags: Record<string, string | boolean>,
  name: string,
): string | undefined {
  const val = flags[name];
  if (typeof val === 'string') return val;
  return undefined;
}

export function getBoolFlag(
  flags: Record<string, string | boolean>,
  name: string,
): boolean {
  return flags[name] === true || flags[name] === 'true';
}

export function getNumberFlag(
  flags: Record<string, string | boolean>,
  name: string,
): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || raw.trim() === '') {
    throw new Error(`Invalid numeric value for --${name}: "${raw}"`);
  }
  return num;
}

export function getNonNegativeNumberFlag(
  flags: Record<string, string | boolean>,
  name: string,
): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || raw.trim() === '') {
    throw new Error(`Invalid numeric value for --${name}: "${raw}" (must be >= 0)`);
  }
  return num;
}

export function getSignedNumberFlag(
  flagsOrParsed: Record<string, string | boolean> | ParsedArgs,
  name: string,
  defaultValue?: number,
): number | undefined {
  const flags =
    'flags' in flagsOrParsed &&
    typeof flagsOrParsed.flags === 'object' &&
    flagsOrParsed.flags !== null &&
    Array.isArray((flagsOrParsed as ParsedArgs).positionals)
      ? (flagsOrParsed as ParsedArgs).flags
      : (flagsOrParsed as Record<string, string | boolean>);
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return defaultValue;
  const num = Number(raw);
  if (!Number.isFinite(num) || raw.trim() === '') {
    throw new Error(`Invalid numeric value for --${name}: "${raw}"`);
  }
  return num;
}
