import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { secretPattern } from './compile.ts';
import { hasCredentialQuery } from './public-catalog.ts';

export const topics = ['models', 'mcps', 'agents'] as const;
type Topic = typeof topics[number];
const text = z.string().min(1);
const offer = z.looseObject({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/),
  title: text, summary: text, url: z.url({ protocol: /^https?$/ }),
  collected_at: text, expired: z.boolean(), deadline: z.string().nullable(),
  section: z.enum(['provider', 'agent']).optional(),
  provider_id: text.optional(), model_ids: z.array(text).optional(),
  free_terms: text.optional(),
});

function checkPublic(value: unknown) {
  if (typeof value === 'string') {
    if (secretPattern.test(value) || /\/Users\/|\/private\/var\/|\/tmp\//.test(value) || /\bBearer\s+[\w.-]{16,}/i.test(value)) {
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

export function validateOffer(topic: Topic, filename: string, input: unknown) {
  const parsed = offer.safeParse(input);
  if (!parsed.success) throw new Error('Invalid offer fields: ' + parsed.error.issues.map(i => i.path.join('.')).join(', '));
  const { id, section } = parsed.data;
  if (filename !== id + '.json' || id.includes('..')) throw new Error('Invalid offer filename');
  if (topic === 'mcps' ? !section : section && section !== (topic === 'models' ? 'provider' : 'agent')) {
    throw new Error('Invalid display section');
  }
  checkPublic(input);
  // Preserve original field order so the generated Free details are stable.
  return input as z.infer<typeof offer>;
}

export async function readOffers(root: string) {
  const seen = new Set<string>();
  const catalogs = [];
  for (const topic of topics) {
    const dir = join(root, 'data', topic, 'offers');
    const items = [];
    for (const name of (await readdir(dir)).sort()) {
      if (!name.endsWith('.json')) continue;
      try {
        const item = validateOffer(topic, name, JSON.parse(await readFile(join(dir, name), 'utf8')));
        if (seen.has(item.id)) throw new Error('Duplicate offer ID');
        seen.add(item.id);
        items.push(item);
      } catch (error) {
        throw new Error(`${topic}/offers/${name}: ${error instanceof SyntaxError ? 'Invalid JSON' : (error as Error).message}`);
      }
    }
    if (!items.length) throw new Error(`Missing ${topic} offers`);
    catalogs.push({ topic, items });
  }
  return catalogs;
}
