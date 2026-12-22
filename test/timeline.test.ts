import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import aliases from '../data/models/timeline-aliases.json' with { type: 'json' };
import { buildTimeline } from '../src/timeline.ts';

const model = (id: string, release_date = '2024-02-29') => ({ id, name: id.split('/')[1], release_date });

test('group by lab and date, preserve month precision, use stable ID ordering and explicit aliases only', () => {
  const rows = [
    model('z/release'), model('a/unpinned'), model('a/second'), model('a/first'),
    model('a/month', '2024-02'), model('z/older', '2024-01-31'),
  ];
  const project = () => buildTimeline({ a: { name: 'A' } }, Object.fromEntries(rows.map(row => [row.id, row])),
    { 'a/unpinned': 'a/first' });
  const result = project();
  assert.deepEqual(result.labs, { a: { name: 'A' }, z: { name: 'z' } });
  assert.deepEqual(result.releases.map(r => [r.date, r.lab]), [
    ['2024-02-29', 'a'], ['2024-02-29', 'z'], ['2024-02', 'a'], ['2024-01-31', 'z'],
  ]);
  assert.deepEqual(result.releases[0].models, [
    { id: 'a/first', name: 'first', aliases: ['a/unpinned'] },
    { id: 'a/second', name: 'second' },
  ]);
  rows.reverse();
  assert.equal(JSON.stringify(project()), JSON.stringify(result));
});

test('reject invalid dates, unknown IDs, alias chains, cross-lab and cross-date aliases', () => {
  const rows = [model('a/first'), model('a/second'), model('b/other'), model('a/old', '2023-01')];
  const sources = Object.fromEntries(rows.map(row => [row.id, row]));
  for (const target of ['a/first', 'a/nope', 'b/other', 'a/old']) {
    assert.throws(() => buildTimeline({}, sources, { 'a/first': target }), /Invalid timeline alias/);
  }
  assert.throws(() => buildTimeline({}, sources, { 'a/first': 'a/second', 'a/second': 'a/first' }), /alias/);
  assert.throws(() => buildTimeline({}, { 'a/x': model('a/x', '2026-02-29') }, {}), /Invalid timeline model/);
});

test('published timeline and checksum match every public definition including V2-only models exactly once', () => {
  const read = (file: string) => readFileSync(new URL('../dist/models/' + file, import.meta.url), 'utf8');
  const { labs, models } = JSON.parse(read('definitions.json'));
  const expected = buildTimeline(labs, models, aliases);
  const snapshot = read('timeline.json');
  assert.equal(snapshot, JSON.stringify(expected) + '\n');
  assert.equal(read('timeline.json.sha256'), createHash('sha256').update(snapshot).digest('hex') + '\n');
  const ids = expected.releases.flatMap(r => r.models.flatMap(m => [m.id, ...m.aliases ?? []]));
  assert.deepEqual(ids.sort(), Object.keys(models).sort());
});
