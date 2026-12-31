import { access, mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { writeAgentSnapshot } from '../src/agent-config.ts';
import { compileCatalogFeed } from '../src/compile.ts';
import { readVerifiedModelSnapshot, writeModelShards } from '../src/model-shards.ts';
import { readModelSourcesAsync } from '../src/model-source.ts';
import { checkSnapshot, linkedProviders, projectApplication } from '../src/public-catalog.ts';
import { loadQuotas } from '../src/quota-source.ts';
import { compareAscii, sha256 } from '../src/shared/constants.ts';
import { mapConcurrent, writeChangedFile } from '../src/shared/fs.ts';
import { writeMcpSnapshots, writeOfferSnapshots, writeSnapshot } from '../src/snapshots.ts';
import { standardCatalog, verifyUpstream } from '../src/standard-catalog.ts';
import { iconsDir, providersDir, root } from './paths.ts';

const modelsDev = 'https://models.dev/api.json?type=all';
const IO_CONCURRENCY = 64;
const {
  values: { source, 'output-dir': outputDir },
} = parseArgs({
  options: { source: { type: 'string' }, 'output-dir': { type: 'string' } },
});

async function readPrimary(): Promise<unknown> {
  if (source) return JSON.parse(await readFile(resolve(source), 'utf8'));
  const response = await fetch(modelsDev, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Models.dev returned HTTP ${response.status}.`);
  return response.json();
}

const [primary, sources] = await Promise.all([readPrimary(), readModelSourcesAsync(providersDir)]);
verifyUpstream(primary);
const { overlay: overlayProviders, bases, links } = sources;
const merged = compileCatalogFeed(primary, overlayProviders);
const catalog = projectApplication(merged);

const iconSet = new Set<string>();
for (const provider of Object.values(catalog)) {
  if (provider.icon) iconSet.add(provider.icon);
}
const sortedIcons = [...iconSet].sort(compareAscii);
const iconAvailability = new Map<string, boolean>();
await mapConcurrent(sortedIcons, IO_CONCURRENCY, async (icon) => {
  try {
    await access(join(iconsDir, icon));
    iconAvailability.set(icon, true);
  } catch {
    iconAvailability.set(icon, false);
  }
});

const missingIcons: string[] = [];
for (const [id, provider] of Object.entries(catalog)) {
  if (provider.icon && !iconAvailability.get(provider.icon)) {
    missingIcons.push(`${id} -> ${provider.icon}`);
  }
}
if (missingIcons.length > 0) {
  throw new Error(`Missing icon files under data/models/icons/: ${missingIcons.slice(0, 10).join(', ')}`);
}

const providers = Object.values(catalog);
const published = join(root, 'dist', 'models');
const modelDist = outputDir ? resolve(outputDir) : published;
const { catalog: previous, verified } = await readVerifiedModelSnapshot(modelDist);
if (previous) {
  const { warnings, ...comparison } = checkSnapshot(previous, catalog, overlayProviders);
  console.log('Compared with previous snapshot:', comparison);
  for (const warning of warnings) console.warn('Catalog change warning:', warning);
} else {
  checkSnapshot({}, catalog, overlayProviders);
  console.log('No previous model index; creating the initial snapshot.');
}

const { catalog: combined, gaps } = standardCatalog(primary, merged, sources);
const shards = linkedProviders(primary, catalog, bases, links);
await loadQuotas(root, shards);
await writeModelShards(modelDist, shards, { verified });

const definitions = { labs: sources.labs, models: sources.definitions };
await Promise.all([
  writeSnapshot(join(modelDist, 'definitions.json'), JSON.stringify(definitions) + '\n'),
  writeSnapshot(join(modelDist, 'api.json'), JSON.stringify(combined.providers) + '\n'),
  writeSnapshot(join(modelDist, 'coverage.json'), JSON.stringify(gaps) + '\n'),
  writeSnapshot(join(modelDist, 'models.json'), JSON.stringify(combined.models) + '\n'),
  writeSnapshot(join(modelDist, 'catalog.json'), JSON.stringify(combined) + '\n'),
]);

if (modelDist === published) {
  async function publishIcons() {
    const publishedIcons = join(modelDist, 'icons');
    await mkdir(publishedIcons, { recursive: true });
    const manifest = await mapConcurrent(sortedIcons, IO_CONCURRENCY, async (icon) => {
      const bytes = await readFile(join(iconsDir, icon));
      await writeChangedFile(join(publishedIcons, icon), bytes);
      return `${sha256(bytes)}  ${icon}\n`;
    });
    await writeChangedFile(join(modelDist, 'icons.sha256'), manifest.join(''));
    const files = await readdir(publishedIcons, { withFileTypes: true });
    const stale = files.filter((file) => file.isFile() && !iconSet.has(file.name));
    await mapConcurrent(stale, IO_CONCURRENCY, (file) => unlink(join(publishedIcons, file.name)));
  }

  const [offers, mcps] = await Promise.all([
    writeOfferSnapshots(root),
    writeMcpSnapshots(root),
    writeAgentSnapshot(root),
    publishIcons(),
  ]);
  for (const { topic, count } of offers) console.log(`Published ${count} ${topic} offers.`);
  console.log(`Published ${mcps} MCP Registry records.`);
}

const models = providers.reduce((count, provider) => count + Object.keys(provider.models).length, 0);
console.log(`Built ${providers.length} providers and ${models} models.`);
