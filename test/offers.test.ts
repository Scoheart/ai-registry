import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { root } from '../scripts/paths.ts';
import { readOffers, validateOffer } from '../src/offers.ts';

const example = {
  id: 'example',
  title: 'Offer',
  summary: 'Allowance',
  url: 'https://example.org',
  collected_at: '2026-12-16',
  expired: false,
  deadline: null,
};

test('offer validation rejects credentials, invalid routing and unsafe IDs', () => {
  for (const overrides of [
    { url: 'https://name:secret@example.org' },
    { id: '../bad' },
    { claim_guide: [{ url: 'https://example.org/?token=secret' }] },
    { api_key: 'secret' },
    { section: 'agent' },
    { title: '' },
  ]) {
    assert.throws(() => validateOffer('models', 'example.json', { ...example, ...overrides }));
  }
  assert.throws(() => validateOffer('mcps', 'example.json', example));
  assert.equal(validateOffer('mcps', 'example.json', { ...example, section: 'agent' }).id, 'example');
});

test('an offer cannot be published under two topics', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'test-offers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const topic of ['models', 'mcps']) {
    const path = join(dir, 'data', topic, 'offers');
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'example.json'), JSON.stringify({ ...example, section: 'provider' }));
  }
  await assert.rejects(readOffers(dir), /Duplicate offer ID/);
});

test('all three offer snapshots carry every field and verify against their checksums', async () => {
  for (const { topic, items } of await readOffers(root)) {
    const file = join(root, 'dist', topic, 'offers.json');
    const raw = await readFile(file);
    assert.deepEqual(JSON.parse(raw.toString()), items);
    assert.equal(createHash('sha256').update(raw).digest('hex'), (await readFile(file + '.sha256', 'utf8')).trim());
  }
});
