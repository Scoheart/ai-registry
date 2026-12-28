import { access } from 'node:fs/promises';
import { join } from 'node:path';

import { readModelOverlayAsync } from '../src/model-source.ts';
import { readOffers } from '../src/offers.ts';
import { compareAscii } from '../src/shared/constants.ts';
import { mapConcurrent } from '../src/shared/fs.ts';
import { iconsDir, providersDir, root } from './paths.ts';

const IO_CONCURRENCY = 64;
const [, overlay] = await Promise.all([readOffers(root), readModelOverlayAsync(providersDir)]);

const uniqueIcons = [
  ...new Set(
    Object.values(overlay)
      .map((provider) => provider.icon)
      .filter((icon): icon is string => typeof icon === 'string' && icon.length > 0),
  ),
].sort(compareAscii);

const availability = new Map<string, boolean>();
await mapConcurrent(uniqueIcons, IO_CONCURRENCY, async (icon) => {
  try {
    await access(join(iconsDir, icon));
    availability.set(icon, true);
  } catch {
    availability.set(icon, false);
  }
});

const errors: string[] = [];
for (const [id, provider] of Object.entries(overlay)) {
  if (provider.icon && !availability.get(provider.icon)) {
    errors.push(`Missing source icon for ${id}: ${provider.icon}`);
  }
}
if (errors.length) throw new Error(errors.join('\n'));
const models = Object.values(overlay).reduce((total, provider) => total + Object.keys(provider.models ?? {}).length, 0);
console.log(`Checked ${Object.keys(overlay).length} provider entries and ${models} model entries.`);
