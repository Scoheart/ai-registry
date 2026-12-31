import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { parse } from 'smol-toml';
import { z } from 'zod';

import type { CatalogFeed } from './compile.ts';
import { validQuota } from './free-quota.ts';
import { isValidProviderId } from './shared/constants.ts';
import { mapConcurrent, readRegularFile, requireRegularDirectory, statIfPresent } from './shared/fs.ts';

const policy = z.strictObject({ version: z.literal(1), pools: z.array(z.record(z.string(), z.unknown())).min(1) });
export function applyQuotas(feed: CatalogFeed, id: string, pools: Record<string, unknown>[]) {
  if (!isValidProviderId(id) || !Object.hasOwn(feed, id)) throw new Error('Unknown quota provider ' + id);
  const seen = new Set<string>();
  for (const { model_ids, ...rule } of pools) {
    if (
      !validQuota(rule) ||
      rule.status === 'unknown' ||
      seen.has(rule.pool) ||
      !Array.isArray(model_ids) ||
      !model_ids.length
    )
      throw new Error('Invalid quota pool ' + id);
    seen.add(rule.pool);
    for (const model of model_ids) {
      if (
        typeof model !== 'string' ||
        !Object.hasOwn(feed[id].models, model) ||
        feed[id].models[model].free !== true ||
        feed[id].models[model].free_quota !== undefined
      )
        throw new Error('Unknown, ineligible or duplicate quota target ' + id + '/' + String(model));
      feed[id].models[model].free_quota = rule;
    }
  }
}
export async function loadQuotas(root: string, feed: CatalogFeed) {
  const dir = join(root, 'data/models/quotas');
  if (!(await statIfPresent(dir))) return;
  await requireRegularDirectory(dir, 'Unsafe quota directory');
  await mapConcurrent(await readdir(dir), 16, async (name) => {
    if (!name.endsWith('.toml')) throw new Error('Invalid quota file ' + name);
    const raw = await readRegularFile(join(dir, name), 'Invalid quota file');
    const { pools } = policy.parse(parse(raw.toString('utf8')));
    applyQuotas(feed, name.slice(0, -5), pools);
  });
}
