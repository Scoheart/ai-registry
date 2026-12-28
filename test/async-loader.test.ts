import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { providersDir } from '../scripts/paths.ts';
import { parseSource, readModelSources, readModelSourcesAsync } from '../src/model-source.ts';
import { mapConcurrent } from '../src/shared/fs.ts';

test('readModelSourcesAsync matches readModelSources exactly across the shipped registry', async () => {
  const syncResult = readModelSources(providersDir);
  const asyncResult = await readModelSourcesAsync(providersDir);
  assert.ok(isDeepStrictEqual(asyncResult, syncResult));
});

test('parseSource returns plain objects while preserving TOML scalar types and safety checks', () => {
  const parsed = parseSource('schema = 2\nname = "Demo"\n[meta]\ncount = 9007199254740993\nnote = "ok"\n', 'demo.toml');
  assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  assert.equal(Object.getPrototypeOf(parsed.meta), Object.prototype);
  assert.equal((parsed.meta as Record<string, unknown>).count, 9007199254740993n);
  const dated = parseSource('schema = 2\ndate = 2026-12-28\nratio = nan\ninf = inf\n', 'scalar.toml');
  assert.ok(dated.date instanceof Date);
  assert.ok(Number.isNaN(dated.ratio));
  assert.equal(dated.inf, Number.POSITIVE_INFINITY);
  assert.throws(() => parseSource('schema = 2\nname = "A"\nname = "B"\n', 'dup.toml'), /duplicate key/);
  assert.throws(() => parseSource('schema = 2\nconstructor = 1\n', 'bad.toml'), /Invalid TOML/);
  assert.throws(() => parseSource('schema = 2\nname = "sk-' + 'x'.repeat(30) + '"\n', 'secret.toml'), /credential/);
});

test('mapConcurrent preserves input order and propagates the first error', async () => {
  const values = [5, 1, 4, 2, 3];
  const output = await mapConcurrent(values, 2, async (value) => {
    await new Promise((resolve) => setTimeout(resolve, value * 2));
    return value * 10;
  });
  assert.deepEqual(output, [50, 10, 40, 20, 30]);
  await assert.rejects(
    mapConcurrent([1, 2, 3], 2, async (value) => {
      if (value === 2) throw new Error('boom');
      return value;
    }),
    /boom/,
  );
  assert.deepEqual(await mapConcurrent([], 4, async (value: number) => value), []);
});
