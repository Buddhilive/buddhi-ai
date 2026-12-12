import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageJsonPath = resolve(rootDir, 'package.json');
const manifestPath = resolve(rootDir, 'public/manifest.webmanifest');
const versionTsPath = resolve(rootDir, 'src/app/version.ts');

const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const version = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0';

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.version !== version) {
  manifest.version = version;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

const versionTsContent = `/** Generated from package.json by scripts/sync-version.mjs. */\nexport const APP_VERSION = '${version}';\n`;
let currentVersionTs = '';
try {
  currentVersionTs = readFileSync(versionTsPath, 'utf8');
} catch {
  // File does not exist yet.
}
if (currentVersionTs !== versionTsContent) {
  writeFileSync(versionTsPath, versionTsContent, 'utf8');
}
