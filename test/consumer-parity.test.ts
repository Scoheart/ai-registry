import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ModelMetadata, Provider } from '../src/models-dev/schema.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('built standard and application catalogs agree with their indexes and provider shards', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'registry-consumers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of ['src', 'scripts', 'package.json']) cpSync(join(root, path), join(dir, path), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  function put(path: string, text: string) {
    const file = join(dir, 'data', 'models', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  put('labs/lab/lab.toml', 'schema = 2\nname = "Lab"\n');
  const labModel = (name: string, extra = '') =>
    `schema = 2\n${extra}name = "${name}"\n` +
    'description = "Synthetic model"\nfamily = "gpt"\nopen_weights = false\nrelease_date = "2025-01-01"\n' +
    '[modalities]\ninput = ["text"]\noutput = ["text"]\n' +
    '[capabilities]\ntools = { supported = false }\nreasoning = { supported = false }\n' +
    'temperature = true\ntop_p = true\ntop_k = false\n[limit]\ncontext = 32000\noutput = 2000\n' +
    '[[benchmarks]]\nname = "Synthetic benchmark"\nscore = 0.75\nmetric = "accuracy"\n';
  put('models/lab/model.toml', labModel('Model'));
  put('models/lab/audio.toml', labModel('Audio', 'type = "audio"\nv2_only = true\n'));
  put('providers/host/provider.toml', 'name = "Host"\ndoc = "https://example.com/docs"\n');
  put('providers/host/gateway.toml', 'version = 1\naliases = ["host-alias"]\n');
  put('providers/host/models/model.toml', 'schema = 2\nbase_model = "lab/model"\nname = "Model"\n');
  put('providers/host/extensions/model.toml', 'version = 1\nfree = true\nfree_conditions = "Eligible accounts"\n');
  put('providers/app-only/provider.toml', 'name = "Application only"\ndoc = "https://example.org/docs"\n');
  put('providers/app-only/models/audio.toml', 'schema = 2\nbase_model = "lab/audio"\nname = "Audio"\n');

  const model = {
    id: 'model',
    name: 'Model',
    description: 'Synthetic model',
    attachment: false,
    reasoning: false,
    tool_call: false,
    release_date: '2025-01-01',
    last_updated: '2025-01-01',
    modalities: { input: ['text'], output: ['text'] },
    open_weights: false,
    limit: { context: 32000, output: 2000 },
    canonical_model_id: 'lab/model',
  };
  const primary = {
    host: {
      id: 'host',
      name: 'Host',
      env: ['EXAMPLE_API_KEY'],
      npm: '@ai-sdk/openai-compatible',
      api: 'https://example.com/v1',
      doc: 'https://example.com/docs',
      models: { model },
    },
  };
  assert(Provider.safeParse(primary.host).success, 'fixture must satisfy the strict V1 provider schema');
  const source = join(dir, 'primary.json');
  const output = join(dir, 'output');
  writeFileSync(source, JSON.stringify(primary));
  const build = spawnSync(process.execPath, ['scripts/build.ts', '--source', source, '--output-dir', output], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(
    build.status,
    0,
    'isolated synthetic catalog build failed:\n' +
      (build.stderr || build.stdout || build.error?.message || 'no build output').slice(-4000),
  );
  const retired = spawnSync(
    process.execPath,
    ['scripts/build.ts', '--source', source, '--output', join(dir, 'retired.json')],
    {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
  assert.notEqual(retired.status, 0, 'the retired single-file output option must be rejected');
  assert(!existsSync(join(dir, 'retired.json')));

  function readSnapshot(path: string) {
    for (const name of [path, path + '.sha256']) {
      assert(
        existsSync(join(output, name)),
        'Missing build output ' +
          name +
          '; available entries: ' +
          (existsSync(output) ? readdirSync(output).join(', ') : '(output directory absent)'),
      );
    }
    const bytes = readFileSync(join(output, path));
    assert.equal(readFileSync(join(output, path + '.sha256'), 'utf8'), hash(bytes) + '\n');
    return JSON.parse(bytes.toString('utf8'));
  }
  const api = readSnapshot('api.json');
  const models = readSnapshot('models.json');
  const combined = readSnapshot('catalog.json');
  const index = readSnapshot('index.json');
  assert(!existsSync(join(output, 'provider-access.json')));
  assert(!existsSync(join(output, 'provider-access.json.sha256')));
  const app = Object.fromEntries(
    Object.keys(index.providers).map((id) => {
      const provider = JSON.parse(readFileSync(join(output, 'providers', id + '.json'), 'utf8'));
      for (const model of Object.values<{ canonical_model_id?: string }>(provider.models))
        delete model.canonical_model_id;
      return [id, provider];
    }),
  );
  const definitions = readSnapshot('definitions.json');
  assert.equal(definitions.labs.lab.name, 'Lab');
  assert.equal(definitions.models['lab/audio'].v2_only, true);
  const coverage = readSnapshot('coverage.json');
  assert.deepEqual(combined, { providers: api, models });
  assert(Object.hasOwn(api, 'host'));
  assert.deepEqual(api.host.env, ['EXAMPLE_API_KEY']);
  assert.equal(api.host.models.model.canonical_model_id, 'lab/model');
  assert(!Object.hasOwn(api, 'app-only'), 'incomplete provider belongs only to the application view');
  assert(Object.hasOwn(app, 'app-only'));
  assert(!Object.hasOwn(app.host, 'env'), 'environment variable names belong only to the standard view');
  assert(!Object.hasOwn(app['app-only'], 'env'));
  assert(!Object.hasOwn(app['app-only'], 'npm'));
  assert.deepEqual(coverage['app-only'].provider, ['env', 'npm']);
  assert.equal(typeof coverage['app-only'].models, 'object');
  assert(Object.hasOwn(models, 'lab/model'));
  assert.equal(models['lab/model'].family, 'gpt');
  assert.deepEqual(models['lab/model'].benchmarks, [{ name: 'Synthetic benchmark', score: 0.75, metric: 'accuracy' }]);
  assert(!Object.hasOwn(models, 'lab/audio'), 'v2-only source must not enter the V1 metadata view');
  for (const provider of Object.values(api)) {
    assert(Provider.safeParse(provider).success, 'published provider must satisfy strict V1 schema');
    for (const field of [
      'connections',
      'aliases',
      'search_names',
      'free',
      'free_until',
      'free_model_count',
      'has_free_models',
      'all_models_free',
    ])
      assert(!Object.hasOwn(provider as object, field));
    for (const offering of Object.values((provider as { models: Record<string, object> }).models)) {
      for (const field of ['free', 'free_until', 'free_conditions', 'connections']) {
        assert(!Object.hasOwn(offering, field), 'application fields must stay out of standard providers');
      }
    }
  }
  for (const metadata of Object.values(models)) {
    assert(ModelMetadata.safeParse(metadata).success, 'published model metadata must satisfy strict V1 schema');
  }
  assert(!Object.hasOwn(app.host, 'free'));
  assert.equal(app.host.has_free_models, true);
  assert.equal(app.host.free_model_count, 1);
  assert.equal(app.host.all_models_free, true);
  assert.equal(app['app-only'].free, undefined);
  assert.equal(app['app-only'].has_free_models, false);
  assert.equal(app['app-only'].free_model_count, 0);
  assert.equal(app['app-only'].all_models_free, false);
  assert.equal(app.host.models.model.free, true);
  assert.equal(index.version, 4);
  assert.deepEqual(index.providers.host.aliases, ['host-alias']);
  assert.deepEqual(Object.keys(index.providers).sort(), Object.keys(app).sort());
  assert.deepEqual(
    readdirSync(join(output, 'providers')).sort(),
    Object.keys(app)
      .map((id) => id + '.json')
      .sort(),
  );
  for (const [id, provider] of Object.entries(app)) {
    const bytes = readFileSync(join(output, 'providers', id + '.json'));
    const shard = JSON.parse(bytes.toString('utf8'));
    const entry = index.providers[id];
    assert.equal(entry.id, id);
    assert.equal(entry.hash, hash(bytes));
    assert.equal(entry.bytes, bytes.length);
    assert.equal(entry.model_count, Object.keys((provider as { models: object }).models).length);
    assert(!Object.hasOwn(entry, 'free'));
    assert(!Object.hasOwn(shard, 'free'));
    for (const field of ['free_until', 'has_free_models', 'free_model_count', 'all_models_free']) {
      assert.equal(entry[field], shard[field], id + ' ' + field);
    }
    assert.equal(entry.name, (provider as { name: string }).name);
    assert(!Object.hasOwn(provider as object, 'env'));
    for (const model of Object.values<Record<string, unknown>>(shard.models)) {
      if (model.canonical_model_id !== undefined) {
        assert(['lab/model', 'lab/audio'].includes(String(model.canonical_model_id)));
        delete model.canonical_model_id;
      }
    }
    assert.deepEqual(shard, provider);
  }
  const hostShard = JSON.parse(readFileSync(join(output, 'providers', 'host.json'), 'utf8'));
  const audioShard = JSON.parse(readFileSync(join(output, 'providers', 'app-only.json'), 'utf8'));
  assert.equal(hostShard.models.model.canonical_model_id, 'lab/model');
  assert.equal(audioShard.models.audio.canonical_model_id, 'lab/audio');
});
