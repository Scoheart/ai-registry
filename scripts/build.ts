import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compilePublicCatalog } from '../src/public-catalog.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const iconsDir = join(root, 'icons');
const modelsDev = 'https://models.dev/api.json?type=all';
const { values: { source, output } } = parseArgs({
  options: { source: { type: 'string' }, output: { type: 'string' } },
});

async function readPrimary() {
  if (source) return JSON.parse(await readFile(resolve(source), 'utf8'));
  const response = await fetch(modelsDev, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Models.dev returned HTTP ${response.status}.`);
  return response.json();
}

const [primary, overlayProviders] = await Promise.all([
  readPrimary(),
  readFile(join(root, 'overlay-providers.json'), 'utf8').then(JSON.parse),
]);
const catalog = compilePublicCatalog(primary, overlayProviders);

const missingIcons: string[] = [];
for (const [id, provider] of Object.entries(catalog)) {
  if (!provider.icon) continue;
  try {
    await access(join(iconsDir, provider.icon));
  } catch {
    missingIcons.push(`${id} -> ${provider.icon}`);
  }
}
if (missingIcons.length > 0) {
  throw new Error(`Missing icon files under icons/: ${missingIcons.slice(0, 10).join(', ')}`);
}

const json = JSON.stringify(catalog, null, 2) + '\n';
const sha = createHash('sha256').update(json).digest('hex');
const destination = output ? resolve(output) : join(root, 'data', 'model-providers.json');
const checksum = destination + '.sha256';
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination + '.tmp', json);
await writeFile(checksum + '.tmp', sha + '\n');
await rename(destination + '.tmp', destination);
await rename(checksum + '.tmp', checksum);

const providers = Object.values(catalog);
const models = providers.reduce((count, provider) => count + Object.keys(provider.models).length, 0);
console.log(`Built ${providers.length} providers and ${models} models. SHA-256 ${sha}`);
