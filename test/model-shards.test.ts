import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CatalogFeed } from '../src/compile.ts';
import { readModelSnapshot, readVerifiedModelSnapshot, writeModelShards } from '../src/model-shards.ts';
import { writeAtomicFile, writeSnapshot } from '../src/snapshots.ts';

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'model-shards-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const noFree = { has_free_models: false, free_model_count: 0, all_models_free: false };
const catalog: CatalogFeed = {
  beta: {
    name: 'βeta',
    doc: 'https://example.com/docs',
    aliases: ['beta-alias'],
    search_names: ['Beta Search'],
    models: {
      'Org/V1.2:free': {
        name: '模型',
        canonical_model_id: 'Lab/Model-V1.2',
        type: 'text',
        cost: { input: 0, output: 1.25 },
      },
      image: { name: 'Image', type: 'image', modalities: { input: ['text'], output: ['image'] } },
      other: { name: 'Other', type: 'text' },
      token: { name: 'Token model', type: 'text' },
    },
  },
  alpha: {
    name: 'Alpha',
    models: {},
    connections: [{ protocol: 'openai-compatible', base_url: null, auth_required: true }],
  },
};

test('writes complete UTF-8 provider shards and a verified deterministic index', async (t) => {
  const dir = await workspace(t);
  await writeModelShards(dir, catalog);
  const indexBytes = await readFile(join(dir, 'index.json'));
  const index = JSON.parse(indexBytes.toString());
  assert.equal(index.version, 4);
  assert.deepEqual(Object.keys(index.providers), ['alpha', 'beta']);
  assert.equal(await readFile(join(dir, 'index.json.sha256'), 'utf8'), hash(indexBytes) + '\n');
  assert.deepEqual(await readdir(join(dir, 'providers')), ['alpha.json', 'beta.json']);
  for (const [id, provider] of Object.entries(catalog)) {
    const bytes = await readFile(join(dir, 'providers', id + '.json'));
    assert.equal(bytes.at(-1), 10);
    assert.deepEqual(JSON.parse(bytes.toString()), { ...provider, ...noFree });
    assert.equal(index.providers[id].hash, hash(bytes));
    assert.equal(index.providers[id].bytes, bytes.length);
    assert.equal(index.providers[id].model_count, Object.keys(provider.models).length);
    assert.equal(index.providers[id].pack, hash(id)[0]);
  }
  assert.deepEqual(index.providers.alpha, {
    id: 'alpha',
    name: 'Alpha',
    hash: index.providers.alpha.hash,
    bytes: index.providers.alpha.bytes,
    model_count: 0,
    ...noFree,
    types: [],
    pack: hash('alpha')[0],
  });
  assert.deepEqual(index.providers.beta.types, ['image', 'text']);
  assert.equal(index.providers.beta.doc, catalog.beta.doc);
  assert.deepEqual(index.providers.beta.aliases, ['beta-alias']);
  assert.deepEqual(index.providers.beta.search_names, ['Beta Search']);
  assert.equal((await readdir(join(dir, 'packs'))).length, 16);
  for (const pack of '0123456789abcdef') {
    const ids = Object.keys(index.providers)
      .filter((id) => index.providers[id].pack === pack)
      .sort();
    const parts = await Promise.all(ids.map((id) => readFile(join(dir, 'providers', id + '.json'))));
    assert.deepEqual(await readFile(join(dir, 'packs', pack + '.jsonl')), Buffer.concat(parts));
  }
  assert.deepEqual(
    { ...(await readModelSnapshot(dir)) },
    {
      alpha: { ...catalog.alpha, ...noFree },
      beta: { ...catalog.beta, ...noFree },
    },
  );
  const beta = JSON.parse(await readFile(join(dir, 'providers', 'beta.json'), 'utf8'));
  assert.equal(beta.models['Org/V1.2:free'].canonical_model_id, 'Lab/Model-V1.2');
});

test('rejects a v2 snapshot and stale v4 summaries even with matching hashes', async (t) => {
  const dir = await workspace(t);
  const pack = hash('alpha')[0];
  const item = { name: 'Alpha', models: { trial: { name: 'Trial', free: true, free_until: '2027-01-31' } } };
  const file = join(dir, 'index.json');
  const row = join(dir, 'providers', 'alpha.json');
  const group = join(dir, 'packs', pack + '.jsonl');
  await mkdir(join(dir, 'providers'));
  await mkdir(join(dir, 'packs'));
  for (const key of '0123456789abcdef') await writeFile(join(dir, 'packs', key + '.jsonl'), '');
  const line = JSON.stringify({ ...item, free: true }) + '\n';
  await writeFile(row, line);
  await writeFile(group, line);
  const legacy = {
    version: 2,
    providers: {
      alpha: {
        id: 'alpha',
        name: 'Alpha',
        hash: hash(line),
        bytes: Buffer.byteLength(line),
        model_count: 1,
        types: [],
        pack,
      },
    },
  };
  await writeSnapshot(file, JSON.stringify(legacy) + '\n');
  await assert.rejects(readModelSnapshot(dir), /version/);
  await rm(file);
  await rm(file + '.sha256');
  await rm(row);
  await rm(join(dir, 'packs'), { recursive: true });
  await writeModelShards(dir, { alpha: item });
  const index = JSON.parse(await readFile(file, 'utf8'));
  const provider = (await readModelSnapshot(dir))!.alpha;
  assert.equal(index.version, 4);
  assert(!Object.hasOwn(provider, 'free'));
  assert(!Object.hasOwn(index.providers.alpha, 'free'));
  assert.equal(index.providers.alpha.free_until, '2027-01-31');
  assert.equal(index.providers.alpha.free_model_count, 1);
  index.providers.alpha.free_model_count = 0;
  await writeSnapshot(file, JSON.stringify(index) + '\n');
  await assert.rejects(readModelSnapshot(dir), /metadata/);
  const forged = JSON.stringify({ ...provider, ...noFree }) + '\n';
  await writeFile(row, forged);
  await writeFile(group, forged);
  Object.assign(index.providers.alpha, noFree, { bytes: Buffer.byteLength(forged), hash: hash(forged) });
  await writeSnapshot(file, JSON.stringify(index) + '\n');
  await assert.rejects(readModelSnapshot(dir), /metadata/);
});

test('rejects inconsistent summaries and malformed access declarations before writing', async (t) => {
  const dir = await workspace(t);
  await assert.rejects(writeModelShards(dir, { alpha: { ...catalog.alpha, free: true } }), /provider/);
  for (const provider of [
    { ...catalog.alpha, free_model_count: 1 },
    { ...catalog.alpha, all_models_free: true },
    { ...catalog.alpha, has_free_models: true },
    { ...catalog.alpha, free_until: '2027-02-30' },
    { ...catalog.alpha, free_until: '2027-01-01' },
    { ...catalog.alpha, models: { bad: { name: 'Bad date', free: true, free_until: 'tomorrow' } } },
  ]) {
    await assert.rejects(writeModelShards(dir, { alpha: provider }), /free/);
  }
  assert.deepEqual(await readdir(dir), []);
});

test('canonical model IDs require nonempty safe path segments and preserve case', async (t) => {
  const dir = await workspace(t);
  for (const canonical_model_id of [
    null,
    '',
    'model',
    '/model',
    'lab/',
    'lab//model',
    './model',
    'lab/../model',
    'lab/./model',
    'lab/\\model',
    'lab/mo\u0000del',
    'lab/mo\ndel',
    'lab/ model',
  ]) {
    await assert.rejects(
      writeModelShards(dir, {
        alpha: {
          name: 'Alpha',
          models: {
            model: { name: 'Model', canonical_model_id },
          },
        },
      }),
      /canonical model ID/,
    );
  }
  await writeModelShards(dir, {
    alpha: {
      name: 'Alpha',
      models: {
        model: { name: 'Model', canonical_model_id: 'MixedCase/Model-V2' },
      },
    },
  });
  const data = JSON.parse(await readFile(join(dir, 'providers', 'alpha.json'), 'utf8'));
  assert.equal(data.models.model.canonical_model_id, 'MixedCase/Model-V2');
});

test('only removes previously indexed shards with matching hashes', async (t) => {
  const dir = await workspace(t);
  await writeModelShards(dir, catalog);
  const providers = join(dir, 'providers');
  await writeFile(join(providers, 'manual.json'), '{"unrelated":true}');
  await writeFile(join(providers, 'notes.txt'), 'keep');
  await symlink(join(dir, 'elsewhere'), join(providers, 'unrelated-link'));
  const checksumFile = join(dir, 'index.json.sha256');
  const checksum = await readFile(checksumFile, 'utf8');
  await writeFile(checksumFile, 'invalid');
  await assert.rejects(writeModelShards(dir, { beta: catalog.beta }), /checksum/);
  assert.ok((await readdir(providers)).includes('alpha.json'));
  await writeFile(checksumFile, checksum);
  await writeModelShards(dir, { beta: catalog.beta });
  assert.equal(await readFile(join(providers, 'manual.json'), 'utf8'), '{"unrelated":true}');
  assert.equal(await readFile(join(providers, 'notes.txt'), 'utf8'), 'keep');
  assert.ok((await readdir(providers)).includes('unrelated-link'));
  assert.ok(!(await readdir(providers)).includes('alpha.json'));
  const index = await readFile(join(dir, 'index.json'), 'utf8');
  await writeFile(join(providers, 'beta.json'), 'externally modified');
  await assert.rejects(writeModelShards(dir, {}), /shard/);
  assert.equal(await readFile(join(providers, 'beta.json'), 'utf8'), 'externally modified');
  assert.equal(await readFile(join(dir, 'index.json'), 'utf8'), index);
  await assert.rejects(writeModelShards(dir, { manual: catalog.alpha }), /shard/);
  assert.equal(await readFile(join(providers, 'manual.json'), 'utf8'), '{"unrelated":true}');
});

test('unchanged content is not rewritten, changed shards update and retired shards disappear', async (t) => {
  const dir = await workspace(t);
  await writeModelShards(dir, catalog);
  const alpha = join(dir, 'providers', 'alpha.json');
  const beta = join(dir, 'providers', 'beta.json');
  const index = join(dir, 'index.json');
  const past = new Date('2020-01-01T00:00:00Z');
  for (const file of [alpha, beta, index, index + '.sha256']) await utimes(file, past, past);
  const reordered: CatalogFeed = {
    alpha: catalog.alpha,
    beta: {
      models: {
        token: catalog.beta.models.token,
        other: catalog.beta.models.other,
        image: catalog.beta.models.image,
        'Org/V1.2:free': catalog.beta.models['Org/V1.2:free'],
      },
      doc: catalog.beta.doc,
      name: catalog.beta.name,
      aliases: catalog.beta.aliases,
      search_names: catalog.beta.search_names,
    },
  };
  await writeModelShards(dir, reordered);
  for (const file of [alpha, beta, index, index + '.sha256']) assert.equal((await stat(file)).mtimeMs, past.getTime());
  await writeModelShards(dir, { beta: { ...catalog.beta, name: 'Updated' } });
  assert.deepEqual(await readdir(join(dir, 'providers')), ['beta.json']);
  assert.notEqual((await stat(beta)).mtimeMs, past.getTime());
  const updated = JSON.parse(await readFile(index, 'utf8'));
  assert.deepEqual(Object.keys(updated.providers), ['beta']);
  assert.equal(updated.providers.beta.hash, hash(await readFile(beta)));
  await writeFile(index + '.sha256', 'bad');
  await assert.rejects(writeModelShards(dir, { beta: { ...catalog.beta, name: 'Updated' } }), /checksum/);
});

test('rejects old indexes, conflicting aliases and modified packs before changing output', async (t) => {
  const dir = await workspace(t);
  const old = JSON.stringify({ version: 1, providers: {} }) + '\n';
  await writeFile(join(dir, 'index.json'), old);
  await writeFile(join(dir, 'index.json.sha256'), hash(old) + '\n');
  await assert.rejects(writeModelShards(dir, catalog), /Unsafe|version/);
  assert.equal(await readFile(join(dir, 'index.json'), 'utf8'), old);
  const fresh = await workspace(t);
  await assert.rejects(
    writeModelShards(fresh, { ...catalog, other: { name: 'Other', aliases: ['beta'], models: {} } }),
    /alias/,
  );
  await writeModelShards(fresh, catalog);
  const index = JSON.parse(await readFile(join(fresh, 'index.json'), 'utf8'));
  await writeFile(join(fresh, 'packs', index.providers.beta.pack + '.jsonl'), 'invalid\n');
  await assert.rejects(writeModelShards(fresh, { alpha: catalog.alpha }), /pack/);
  assert((await readdir(join(fresh, 'providers'))).includes('beta.json'));
});

test('rejects traversal, symlinks, unsafe output and sensitive input before publication', async (t) => {
  const dir = await workspace(t);
  for (const id of ['../escape', 'a/b', '__proto__', 'constructor', 'Bad', '.', 'a'.repeat(251)]) {
    await assert.rejects(writeModelShards(dir, Object.fromEntries([[id, catalog.alpha]])), /provider ID/);
  }
  for (const provider of [
    { ...catalog.alpha, env: { TOKEN: 'private' } },
    { ...catalog.alpha, name: 'sk-' + 'x'.repeat(30) },
    { ...catalog.alpha, doc: 'https://user:pass@example.com' },
    { ...catalog.alpha, models: { model: { name: 'Model', cost: { api_key: 'private' } } } },
  ]) {
    await assert.rejects(writeModelShards(dir, { alpha: provider }), /public|Sensitive/);
  }
  const outside = join(dir, 'outside');
  await mkdir(outside);
  const destination = join(dir, 'destination');
  await mkdir(destination);
  await symlink(outside, join(destination, 'providers'), 'dir');
  await assert.rejects(writeModelShards(destination, catalog), /Unsafe/);
  const second = join(dir, 'second');
  await mkdir(join(second, 'providers'), { recursive: true });
  await symlink(join(outside, 'target'), join(second, 'providers', 'alpha.json'));
  await assert.rejects(writeModelShards(second, catalog), /Unsafe/);
  const third = join(dir, 'third');
  await mkdir(third);
  await symlink(join(outside, 'target'), join(third, 'index.json'));
  await assert.rejects(writeModelShards(third, catalog), /Unsafe/);
  assert.deepEqual(await readdir(outside), []);
});

test('snapshot writes never follow preexisting temporary or destination symlinks', async (t) => {
  const dir = await workspace(t);
  const outside = join(dir, 'outside.txt');
  const destination = join(dir, 'snapshot.json');
  await writeFile(outside, 'untouched');
  for (const path of [destination, destination + '.sha256', destination + '.tmp', destination + '.sha256.tmp']) {
    await symlink(outside, path);
  }
  const content = '{"safe":true}\n';
  assert.equal(await writeSnapshot(destination, content), hash(content));
  assert.equal(await readFile(outside, 'utf8'), 'untouched');
  assert.equal(await readFile(destination, 'utf8'), content);
  assert.equal(await readFile(destination + '.sha256', 'utf8'), hash(content) + '\n');
  assert.equal(await readFile(destination + '.tmp', 'utf8'), 'untouched');
  assert.equal(await readFile(destination + '.sha256.tmp', 'utf8'), 'untouched');

  const directory = join(dir, 'not-a-file');
  await mkdir(directory);
  await assert.rejects(writeAtomicFile(directory, 'cannot rename to a directory'));
  assert(!(await readdir(dir)).some((name) => name.startsWith('not-a-file.tmp-')));
});

test('readVerifiedModelSnapshot token reuses verified state and ignores mismatched directories', async (t) => {
  const dir = await workspace(t);
  const other = await workspace(t);
  await writeModelShards(dir, catalog);
  const { catalog: loaded, verified } = await readVerifiedModelSnapshot(dir);
  assert.ok(verified);
  assert.deepEqual(
    { ...loaded },
    {
      alpha: { ...catalog.alpha, ...noFree },
      beta: { ...catalog.beta, ...noFree },
    },
  );
  await writeModelShards(dir, { beta: catalog.beta }, { verified });
  assert.deepEqual(await readdir(join(dir, 'providers')), ['beta.json']);
  await writeModelShards(other, catalog);
  await writeFile(join(other, 'index.json.sha256'), 'bad');
  // A token issued for `dir` must never bypass verification of `other`.
  await assert.rejects(writeModelShards(other, catalog, { verified }), /checksum/);
});

test('v4 distinguishes unknown quota from unlimited and rejects invalid or misplaced policies', async (t) => {
  const dir = await workspace(t);
  const trial = { name: 'Trial', free: true };
  await writeModelShards(dir, { alpha: { name: 'A', models: { trial } } });
  assert.deepEqual((await readModelSnapshot(dir))!.alpha.models.trial.free_quota, {
    status: 'unknown',
    reason: 'no_terms',
  });
  for (const patch of [
    { free_quota: { status: 'unlimited' } },
    { free: false, free_quota: { status: 'unknown', reason: 'no_terms' } },
    { free_quota: { status: 'unknown', reason: 'no_terms', amount: 0 } },
  ]) {
    await assert.rejects(
      writeModelShards(dir, { alpha: { name: 'A', models: { trial: { ...trial, ...patch } } } }),
      /quota/iu,
    );
  }
});
