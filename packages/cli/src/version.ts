import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version?: string };

export const CLI_VERSION = pkg.version ?? '0.4.0';
export const LAYOUT_SEMVER_RANGE = `^${CLI_VERSION}`;
