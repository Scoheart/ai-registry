import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readOffers } from '../src/offers.ts';
import { lintModelOverlay } from '../src/model-lint.ts';
import { iconsDir, overlayPath, root } from './paths.ts';

await readOffers(root);
const overlay = lintModelOverlay(await readFile(join(root, overlayPath), 'utf8'));
const missing = await Promise.all(Object.entries(overlay).map(async ([id, provider]) => {
  if (!provider.icon) return null;
  try {
    await access(join(iconsDir, provider.icon));
    return null;
  } catch {
    return `Missing source icon for ${id}: ${provider.icon}`;
  }
}));
const errors = missing.filter(message => message !== null);
if (errors.length) throw new Error(errors.join('\n'));
const models = Object.values(overlay).reduce((total, provider) => total + Object.keys(provider.models ?? {}).length, 0);
console.log(`Checked ${Object.keys(overlay).length} provider entries and ${models} model entries.`);
