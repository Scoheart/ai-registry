import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { secretPattern } from './compile.ts';
import { validQuota, type FreeQuota } from './free-quota.ts';
import { compareAscii } from './shared/constants.ts';
import { mapConcurrent } from './shared/fs.ts';
import { hasCredentialQuery } from './shared/url.ts';

export const topics = ['models', 'mcps', 'agents'] as const;
export type Topic = (typeof topics)[number];
const IO_CONCURRENCY = 64;

const text = z.string().min(1);
const offer = z.looseObject({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/),
  title: text,
  summary: text,
  url: z.url({ protocol: /^https?$/ }),
  collected_at: text,
  expired: z.boolean(),
  deadline: z.string().nullable(),
  section: z.enum(['provider', 'agent']).optional(),
  provider_id: text.optional(),
  model_ids: z.array(text).optional(),
  free_terms: text.optional(),
  free_quota: z.custom<FreeQuota>(validQuota).optional(),
});

export type Offer = z.infer<typeof offer>;

function checkPublic(value: unknown): void {
  if (typeof value === 'string') {
    if (
      secretPattern.test(value) ||
      /\/Users\/|\/private\/var\/|\/tmp\//.test(value) ||
      /\bBearer\s+[\w.-]{16,}/i.test(value)
    ) {
      throw new Error('Private content in offer');
    }
    if (/^https?:\/\/\S+$/i.test(value)) {
      const url = new URL(value);
      if (url.username || url.password || hasCredentialQuery(url, true)) throw new Error('Credential in URL');
    }
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (/^(?:api[_-]?key|token|password|secret|authorization|cookie|__proto__|constructor|prototype)$/i.test(key)) {
        throw new Error('Forbidden field in offer');
      }
      checkPublic(child);
    }
  }
}

export function validateOffer(topic: Topic, filename: string, input: unknown): Offer {
  const parsed = offer.safeParse(input);
  if (!parsed.success) {
    throw new Error('Invalid offer fields: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', '));
  }
  const { id, section } = parsed.data;
  if (filename !== id + '.json' || id.includes('..')) throw new Error('Invalid offer filename');
  if (topic === 'mcps' ? !section : section && section !== (topic === 'models' ? 'provider' : 'agent')) {
    throw new Error('Invalid display section');
  }
  checkPublic(input);
  // Preserve original field order so the generated Free details are stable.
  const item = input as Offer;
  return item.free_quota
    ? item
    : { ...item, free_quota: { status: 'unknown', reason: item.free_terms ? 'unresolved' : 'no_terms' } };
}

export async function readOffers(root: string): Promise<{ topic: Topic; items: Offer[] }[]> {
  const seen = new Set<string>();
  const catalogs: { topic: Topic; items: Offer[] }[] = [];
  for (const topic of topics) {
    const dir = join(root, 'data', topic, 'offers');
    const names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort(compareAscii);
    const items = await mapConcurrent(names, IO_CONCURRENCY, async (name) => {
      try {
        const raw = await readFile(join(dir, name), 'utf8');
        return validateOffer(topic, name, JSON.parse(raw));
      } catch (error) {
        throw new Error(
          `${topic}/offers/${name}: ${error instanceof SyntaxError ? 'Invalid JSON' : (error as Error).message}`,
          { cause: error },
        );
      }
    });
    for (const item of items) {
      if (seen.has(item.id)) {
        throw new Error(`${topic}/offers/${item.id}.json: Duplicate offer ID`);
      }
      seen.add(item.id);
    }
    if (!items.length) throw new Error(`Missing ${topic} offers`);
    catalogs.push({ topic, items });
  }
  return catalogs;
}
