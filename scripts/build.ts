import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { lintModelOverlay } from '../src/model-lint.ts';
import { checkSnapshot, compilePublicCatalog } from '../src/public-catalog.ts';
import { writeMcpSnapshots, writeOfferSnapshots, writeSnapshot } from './snapshots.ts';
import { iconsDir, overlayPath, root } from './paths.ts';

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
  readFile(join(root, overlayPath), 'utf8').then(lintModelOverlay),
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
  throw new Error(`Missing icon files under data/models/icons/: ${missingIcons.slice(0, 10).join(', ')}`);
}

const json = JSON.stringify(catalog, null, 2) + '\n';
const providers = Object.values(catalog);
const modelDist = join(root, 'dist', 'models');
const snapshot = join(modelDist, 'model-providers.json');
const destination = output ? resolve(output) : snapshot;
if (destination === snapshot) {
  // Validate before writing any part of dist, including the MCP catalog and icons.
  const previous = JSON.parse(await readFile(snapshot, 'utf8'));
  const { warnings, ...comparison } = checkSnapshot(previous, catalog, overlayProviders);
  console.log('Compared with previous snapshot:', comparison);
  for (const warning of warnings) console.warn('Catalog change warning:', warning);
}
if (!output) {
  await writeOfferSnapshots(root);
  await writeMcpSnapshots(root);
  const publishedIcons = join(modelDist, 'icons');
  const icons = new Set(providers.flatMap(provider => provider.icon ? [provider.icon] : []));
  await mkdir(publishedIcons, { recursive: true });
  const manifest = await Promise.all([...icons].sort().map(async icon => {
    const bytes = await readFile(join(iconsDir, icon));
    await writeFile(join(publishedIcons, icon), bytes);
    return `${createHash('sha256').update(bytes).digest('hex')}  ${icon}\n`;
  }));
  await writeFile(join(modelDist, 'icons.sha256'), manifest.join(''));
  const files = await readdir(publishedIcons, { withFileTypes: true });
  await Promise.all(files.filter(file => file.isFile() && !icons.has(file.name))
    .map(file => unlink(join(publishedIcons, file.name))));
}
const sha = await writeSnapshot(destination, json);
const models = providers.reduce((count, provider) => count + Object.keys(provider.models).length, 0);
console.log(`Built ${providers.length} providers and ${models} models. SHA-256 ${sha}`);
