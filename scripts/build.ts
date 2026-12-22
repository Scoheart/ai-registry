import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readModelSnapshot, writeModelShards } from './model-shards.ts';
import { readModelSources } from '../src/model-source.ts';
import { buildTimeline } from '../src/timeline.ts';
import timelineAliases from '../data/models/timeline-aliases.json' with { type: 'json' };
import { compileCatalogFeed } from '../src/compile.ts';
import { standardCatalog, verifyUpstream } from '../src/standard-catalog.ts';
import { checkSnapshot, projectApplication, linkedProviders } from '../src/public-catalog.ts';
import { writeMcpSnapshots, writeOfferSnapshots, writeSnapshot } from './snapshots.ts';
import { iconsDir, providersDir, root } from './paths.ts';

const modelsDev = 'https://models.dev/api.json?type=all';
const { values: { source, 'output-dir': outputDir } } = parseArgs({
  options: { source: { type: 'string' }, 'output-dir': { type: 'string' } },
});

async function readPrimary() {
  if (source) return JSON.parse(await readFile(resolve(source), 'utf8'));
  const response = await fetch(modelsDev, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Models.dev returned HTTP ${response.status}.`);
  return response.json();
}

const [primary, sources] = await Promise.all([
  readPrimary(),
  readModelSources(providersDir),
]);
verifyUpstream(primary);
const { overlay: overlayProviders, bases, links } = sources;
const merged = compileCatalogFeed(primary, overlayProviders);
const catalog = projectApplication(merged);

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

const providers = Object.values(catalog);
const published = join(root, 'dist', 'models');
const modelDist = outputDir ? resolve(outputDir) : published;
const previous = await readModelSnapshot(modelDist);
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
const timeline = buildTimeline(sources.labs, sources.definitions, timelineAliases);
await writeModelShards(modelDist, shards);
await writeSnapshot(join(modelDist, 'timeline.json'), JSON.stringify(timeline) + '\n');
const definitions = { labs: sources.labs, models: sources.definitions };
await writeSnapshot(join(modelDist, 'definitions.json'), JSON.stringify(definitions) + '\n');
await writeSnapshot(join(modelDist, 'api.json'), JSON.stringify(combined.providers) + '\n');
await writeSnapshot(join(modelDist, 'coverage.json'), JSON.stringify(gaps) + '\n');
await writeSnapshot(join(modelDist, 'models.json'), JSON.stringify(combined.models) + '\n');
await writeSnapshot(join(modelDist, 'catalog.json'), JSON.stringify(combined) + '\n');
if (modelDist === published) {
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
const models = providers.reduce((count, provider) => count + Object.keys(provider.models).length, 0);
console.log(`Built ${providers.length} providers and ${models} models.`);
