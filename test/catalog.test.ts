import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { LabMetadataV2, LabModelV2 } from '../src/models-dev/schema-v2.ts';
import { ModelMetadata, Provider } from '../src/models-dev/schema.ts';
import { checkSnapshot, compilePublicCatalog } from '../src/public-catalog.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

const primary = {
  openrouter: {
    name: 'OpenRouter',
    api: 'https://openrouter.ai/api/v1',
    models: { 'openrouter/free': { name: 'Free Models Router', cost: { input: 0, output: 0 } } },
  },
  vercel: { name: 'Vercel AI Gateway', models: {} },
};

const overlayProviders: import('../src/compile.ts').CatalogOverlayMap = {
  openrouter: {
    _existing_only: true,
    models: { 'openrouter/free': { free: true } },
  },
  teleai: {
    id: 'teleai',
    name: 'TeleAI',
    api: 'https://api-maas.teleai.com.cn/v1',
    connections: [{ protocol: 'openai-responses', base_url: 'https://api-maas.teleai.com.cn/v1', auth_required: true }],
    models: { 'synthetic-preview': { name: 'Preview', free: true } },
  },
  vercel: {
    _existing_only: true,
    aliases: ['vercel-ai-gateway'],
    connections: [{ protocol: 'openai-compatible', base_url: 'https://ai-gateway.vercel.sh/v1', auth_required: true }],
  },
  'local-template': {
    id: 'local-template',
    name: 'Local template',
    api: 'http://127.0.0.1:11434/v1',
    connections: [{ protocol: 'openai-compatible', base_url: 'http://127.0.0.1:11434/v1', auth_required: false }],
    models: {},
  },
};

test('retains overlay providers, aliases, and exact model IDs in a Models.dev feed', () => {
  const feed = compilePublicCatalog(primary, overlayProviders);
  assert.equal(feed.openrouter.models['openrouter/free'].id, 'openrouter/free');
  assert.equal(feed.openrouter.models['openrouter/free'].free, true);
  assert.deepEqual(feed.openrouter.models['openrouter/free'].cost, { input: 0, output: 0 });
  assert.equal(feed.teleai.connections?.[0].protocol, 'openai-responses');
  assert.equal(feed.teleai.npm, '@ai-sdk/openai');
  assert.equal(feed.teleai.models['synthetic-preview'].id, 'synthetic-preview');
  assert.deepEqual(feed.vercel.aliases, ['vercel-ai-gateway']);
  assert.equal(feed['local-template'].connections?.[0].base_url, null);
});

test('supports disabling a provider and skipping _existing_only entries when absent', () => {
  const feed = compilePublicCatalog(primary, {
    vercel: { _disabled: true },
    'absent-upstream': { _existing_only: true, icon: 'openai.svg' },
  });
  assert.equal(Object.hasOwn(feed, 'vercel'), false);
  assert.equal(Object.hasOwn(feed, 'absent-upstream'), false);
});

test('rejects endpoint credentials and excludes account metadata', () => {
  assert.throws(
    () => compilePublicCatalog(primary, { openrouter: { api: 'https://user:placeholder@example.com/v1' } }),
    /credentials/,
  );
  assert.throws(
    () => compilePublicCatalog(primary, { openrouter: { api_key_url: 'https://user:placeholder@example.com/keys' } }),
    /credentials/,
  );
  const feed = compilePublicCatalog(primary, { openrouter: { owner_id: 'fixture', credential_id: 'fixture' } });
  assert.equal(Object.hasOwn(feed.openrouter, 'owner_id'), false);
  assert.equal(Object.hasOwn(feed.openrouter, 'credential_id'), false);
});

test('materializes protocol routes for supported Models.dev SDKs', () => {
  const feed = compilePublicCatalog(
    {
      ...primary,
      anthropic: { name: 'Anthropic', npm: '@ai-sdk/anthropic', models: {} },
      'example-chat': {
        name: 'Example Chat',
        npm: '@ai-sdk/openai-compatible',
        api: 'https://api.example.com/v1',
        models: {},
      },
      'unsupported-sdk': { name: 'Unknown SDK', npm: '@example/sdk', models: {} },
    },
    {},
  );
  assert.deepEqual(feed.anthropic.connections, [
    { protocol: 'anthropic', base_url: 'https://api.anthropic.com/v1', auth_required: true },
  ]);
  assert.deepEqual(feed['example-chat'].connections, [
    { protocol: 'openai-compatible', base_url: 'https://api.example.com/v1', auth_required: true },
  ]);
  assert.equal(feed['unsupported-sdk'].connections, undefined);
});

test('tenant placeholders never become callable default endpoints', () => {
  const feed = compilePublicCatalog(
    {
      ...primary,
      'tenant-gateway': {
        name: 'Tenant Gateway',
        api: 'https://api.example.com/teams/%3Ctenant%3E/v1',
        npm: '@ai-sdk/openai-compatible',
        models: {},
      },
    },
    {},
  );
  assert.equal(feed['tenant-gateway'].api, null);
  assert.equal(feed['tenant-gateway'].models_url, undefined);
});

test('publishes models_url, api_key_url, doc, and icon metadata', () => {
  const withDocs = {
    openrouter: { ...primary.openrouter, npm: '@openrouter/ai-sdk-provider', doc: 'https://openrouter.ai/docs/models' },
  };
  const feed = compilePublicCatalog(withDocs, {
    openrouter: {
      _existing_only: true,
      api_key_url: 'https://openrouter.ai/settings/keys',
      icon: 'openrouter.png',
    },
  });
  assert.equal(feed.openrouter.models_url, 'https://openrouter.ai/api/v1/models');
  assert.equal(feed.openrouter.api_key_url, 'https://openrouter.ai/settings/keys');
  assert.equal(feed.openrouter.doc, 'https://openrouter.ai/docs/models');
  assert.equal(feed.openrouter.icon, 'openrouter.png');
  assert.throws(() => compilePublicCatalog(withDocs, { openrouter: { icon: '../evil.png' } }));
});

test('source data and public artifacts have separate, canonical locations', () => {
  const files = (path: string) =>
    readdirSync(join(repoRoot, path))
      .filter((name) => !name.startsWith('.'))
      .sort();
  assert.deepEqual(files('data'), ['agents', 'mcps', 'models']);
  // Both contracts have an exact file list. Unknown entries still fail the offers assertion.
  const agentInputs = files('data/agents');
  const agentArtifacts = files('dist/agents');
  const config = (name: string) => name.startsWith('configuration');
  assert.deepEqual(agentInputs.filter(config), ['configuration-index.json', 'configurations']);
  assert.deepEqual(agentArtifacts.filter(config), ['configurations.json', 'configurations.json.sha256']);
  assert.deepEqual(
    agentInputs.filter((name) => !config(name)),
    ['gateway', 'offers'],
  );
  assert.deepEqual(files('data/mcps'), ['offers', 'servers.json']);
  assert.deepEqual(files('data/models'), [
    'icons',
    'labs',
    'models',
    'offers',
    'pricing-rules.json',
    'providers',
    'quotas',
  ]);
  assert.deepEqual(files('dist'), ['agents', 'mcps', 'models']);
  assert.deepEqual(
    agentArtifacts.filter((name) => !config(name)),
    ['gateway.json', 'gateway.json.sha256', 'offers.json', 'offers.json.sha256'],
  );
  assert.deepEqual(files('dist/mcps'), ['offers.json', 'offers.json.sha256', 'servers.json', 'servers.json.sha256']);
  for (const name of [
    'icons',
    'icons.sha256',
    'index.json',
    'index.json.sha256',
    'offers.json',
    'offers.json.sha256',
  ]) {
    assert(files('dist/models').includes(name));
  }
  assert(!files('.').includes('icons'));
  assert(!files('.').includes('overlay-providers.json'));
});

test('publishes a checked model snapshot and every referenced source icon', () => {
  const published = join(repoRoot, 'dist', 'models');
  const snapshotBytes = readFileSync(join(published, 'index.json'));
  const sha = createHash('sha256').update(snapshotBytes).digest('hex') + '\n';
  assert.equal(readFileSync(join(published, 'index.json.sha256'), 'utf8'), sha);
  const snapshot = JSON.parse(snapshotBytes.toString('utf8')) as {
    version: number;
    providers: Record<string, unknown>;
  };
  assert.equal(snapshot.version, 4);
  const icons = [
    ...new Set(
      Object.keys(snapshot.providers).flatMap((id) => {
        const provider = JSON.parse(readFileSync(join(published, 'providers', id + '.json'), 'utf8')) as {
          icon?: string;
        };
        return provider.icon ? [provider.icon] : [];
      }),
    ),
  ].sort();
  assert.deepEqual(readdirSync(join(published, 'icons')).sort(), icons);
  const manifest = icons
    .map((icon) => {
      const iconBytes = readFileSync(join(published, 'icons', icon));
      assert.deepEqual(iconBytes, readFileSync(join(repoRoot, 'data', 'models', 'icons', icon)), icon);
      return `${createHash('sha256').update(iconBytes).digest('hex')}  ${icon}\n`;
    })
    .join('');
  assert.equal(readFileSync(join(published, 'icons.sha256'), 'utf8'), manifest);
});

test('provider retirement warns but does not stop publication', () => {
  const previous = compilePublicCatalog(
    {
      ...primary,
      'hetzner-experiments': { name: 'Hetzner Experiments', models: { preview: { name: 'Preview' } } },
    },
    overlayProviders,
  );
  const next = compilePublicCatalog({ vercel: primary.vercel }, overlayProviders);
  assert.deepEqual(checkSnapshot(previous, next, {}).warnings.sort(), [
    'at least 10% of models removed',
    'hetzner-experiments lost 1/1 models',
    'openrouter disappeared',
  ]);
  assert.deepEqual(
    checkSnapshot(previous, next, {
      openrouter: { _disabled: true },
      'hetzner-experiments': { _disabled: true },
    }).warnings,
    [],
  );
});

test('model loss, route changes and lost base prices warn without blocking publication', () => {
  const many = Object.fromEntries(
    Array.from({ length: 20 }, (_, i) => [String(i), { name: String(i), cost: { input: 1, output: 2 } }]),
  );
  const previous = compilePublicCatalog(
    { sample: { name: 'Sample', models: many, npm: '@ai-sdk/openai', api: 'https://a.example.com' } },
    {},
  );
  const next = structuredClone(previous);
  next.sample.connections![0].base_url = 'https://b.example.com';
  for (let i = 0; i < 10; i++) delete next.sample.models[String(i)];
  delete next.sample.models['10'].cost;
  delete next.sample.models['11'].cost;
  assert.deepEqual(checkSnapshot(previous, next, {}).warnings, [
    'sample lost 10/20 models',
    'sample changed default route',
    'at least 10% of models removed',
    'at least 10% of prices removed',
  ]);
});

test('empty model snapshots and conflicting aliases still block publication', () => {
  const previous = compilePublicCatalog(primary, overlayProviders);
  assert.throws(() => checkSnapshot(previous, {}, {}), /no models/i);
  assert.throws(() => checkSnapshot(previous, { vercel: previous.vercel }, {}), /no models/i);
  const next = structuredClone(previous);
  next.openrouter.aliases = ['vercel'];
  assert.throws(() => checkSnapshot(previous, next, {}), /Conflicting provider alias/);
});

test('preserves context pricing, validates tiers and detects loss of nested pricing', () => {
  const tier = { input: 3, output: 6, cache_read: 0, tier: { type: 'context', size: 272000 } };
  const compile = (tiers: unknown[]) =>
    compilePublicCatalog(
      {
        p: {
          name: 'P',
          models: {
            m: {
              name: 'M',
              cost: { input: 1, output: 2, tiers, context_over_200k: { input: 3, output: 6 } },
              limit: { context: 100, output: 500, input: 0 },
            },
          },
        },
      },
      {},
    );
  const published = compile([{ ...tier, private_id: 42 }]);
  const model = published.p.models.m;
  assert.deepEqual(model.cost?.tiers, [tier]);
  assert.deepEqual(model.cost?.context_over_200k, { input: 3, output: 6 });
  assert.deepEqual(model.limit, { context: 100 });
  assert.throws(() => compile([tier, tier]), /duplicate/);
  assert.throws(() => compile([{ ...tier, input: -1 }]), /rates/);
  assert.deepEqual(checkSnapshot(published, compile([]), {}).warnings, ['1 models lost context tiers']);
});

test('upstream pages and inferred URLs do not expose credentials, docs or unsupported endpoints', () => {
  const result = compilePublicCatalog(
    {
      sample: {
        name: 'Sample',
        api: 'https://example.com/v1',
        doc: 'https://example.com/docs?access_token=placeholder',
        api_key_url: 'https://example.com/keys?%74oken=fixture',
        models: { m: { name: 'M' } },
      },
    },
    {},
  );
  assert.equal(result.sample.doc, undefined);
  assert.equal(result.sample.api_key_url, undefined);
  assert.equal(result.sample.models_url, undefined);
  assert.equal(
    compilePublicCatalog(primary, {
      openrouter: {
        models_url: 'https://openrouter.ai/docs/api-reference/models',
      },
    }).openrouter.models_url,
    undefined,
  );
});

test('changing origin drops inherited provider terms and stale list URLs', () => {
  const feed = compilePublicCatalog(
    {
      x: {
        name: 'X',
        free: true,
        free_until: '2027-01-01',
        api: 'https://a.example.com',
        npm: '@ai-sdk/openai',
        models_url: 'https://a.example.com/v1/models',
        models: { m: { name: 'M', free: true, cost: { input: 1, output: 2 } } },
      },
    },
    { x: { api: 'https://b.example.com/v1' } },
  );
  assert.equal(feed.x.free, undefined);
  assert.equal(feed.x.free_until, undefined);
  assert.equal(feed.x.models_url, 'https://b.example.com/v1/models');
  assert.equal(feed.x.models.m.cost, undefined);
});

test('published identity catalogs and API snapshots are consistent', (t) => {
  const published = join(repoRoot, 'dist', 'models');
  if (!existsSync(join(published, 'api.json'))) {
    t.skip('The standard model snapshots have not been generated.');
    return;
  }
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const snapshot = (name: string) => {
    const bytes = readFileSync(join(published, name));
    assert.equal(readFileSync(join(published, name + '.sha256'), 'utf8'), hash(bytes) + '\n', name + ' checksum');
    return JSON.parse(bytes.toString('utf8'));
  };
  // Boolean assertions keep failure output bounded even for the full catalog.
  const same = (a: unknown, b: unknown, label: string) => assert(isDeepStrictEqual(a, b), label);
  const api = snapshot('api.json');
  const models = snapshot('models.json');
  const catalog = snapshot('catalog.json');
  const coverage = snapshot('coverage.json');
  const index = snapshot('index.json');
  const application = Object.fromEntries(
    Object.keys(index.providers).map((id) => [
      id,
      JSON.parse(readFileSync(join(published, 'providers', id + '.json'), 'utf8')),
    ]),
  );
  assert.equal(index.version, 4);
  same(catalog.providers, api, 'Catalog providers differ from API');
  same(catalog.models, models, 'Catalog models differ from models snapshot');

  for (const [id, model] of Object.entries(models)) {
    const result = ModelMetadata.safeParse(model);
    assert(result.success, 'Invalid lab model: ' + id);
    assert((model as { id: string }).id === id, 'Lab model ID mismatch: ' + id);
  }
  for (const [id, provider] of Object.entries(api)) {
    const result = Provider.safeParse(provider);
    assert(result.success, 'Invalid standard provider: ' + id);
    assert(result.data.id === id, 'Standard provider ID mismatch: ' + id);
    for (const model of Object.values(result.data.models)) {
      if (model.canonical_model_id !== undefined) {
        assert(Object.hasOwn(models, model.canonical_model_id), 'Unresolved standard model link: ' + id);
      }
    }
  }

  for (const [id, provider] of Object.entries(application) as [string, { models: Record<string, unknown> }][]) {
    const gap = coverage[id];
    if (!Object.hasOwn(api, id)) {
      assert(Array.isArray(gap?.provider) && gap.provider.length > 0, 'Missing provider coverage: ' + id);
    }
    for (const key of Object.keys(provider.models)) {
      if (!Object.hasOwn(api[id]?.models ?? {}, key)) {
        assert(
          (Array.isArray(gap?.provider) && gap.provider.length > 0) ||
            (Array.isArray(gap?.models?.[key]) && gap.models[key].length > 0),
          'Missing model coverage: ' + id,
        );
      }
    }
  }
  const definitions = snapshot('definitions.json');
  for (const [id, metadata] of Object.entries(definitions.labs)) {
    assert(LabMetadataV2.safeParse(metadata).success, 'Invalid lab: ' + id);
  }
  const labIds = new Set(Object.keys(definitions.models));
  for (const id of labIds) {
    const model = definitions.models[id];
    assert(model.id === id && LabModelV2.safeParse(model).success, 'Invalid lab definition: ' + id);
    assert(Object.hasOwn(models, id) === !model.v2_only, 'Incorrect standard lab membership: ' + id);
  }
  same(
    Object.keys(index.providers).sort(),
    Object.keys(application).sort(),
    'Index provider set differs from application',
  );
  same(
    readdirSync(join(published, 'providers')).sort(),
    Object.keys(application)
      .map((id) => id + '.json')
      .sort(),
    'Unexpected provider shard set',
  );
  for (const [id, entry] of Object.entries<{
    id: string;
    name: string;
    doc?: string;
    hash: string;
    bytes: number;
    model_count: number;
    types: string[];
  }>(index.providers)) {
    const bytes = readFileSync(join(published, 'providers', id + '.json'));
    assert(entry.hash === hash(bytes) && entry.bytes === bytes.length, 'Shard checksum or size mismatch: ' + id);
    const shard = JSON.parse(bytes.toString('utf8'));
    assert(entry.id === id && entry.name === shard.name && entry.doc === shard.doc, 'Index metadata mismatch: ' + id);
    const packedEntry = entry as typeof entry & { pack: string; aliases?: string[]; search_names?: string[] };
    assert.equal(packedEntry.pack, createHash('sha256').update(id).digest('hex')[0], 'Pack mismatch: ' + id);
    same(packedEntry.aliases ?? [], shard.aliases ?? [], 'Index aliases mismatch: ' + id);
    same(packedEntry.search_names ?? [], shard.search_names ?? [], 'Index search names mismatch: ' + id);
    assert(entry.model_count === Object.keys(shard.models).length, 'Index model count mismatch: ' + id);
    const count = Object.values(shard.models).filter((model: any) => model.free === true).length;
    assert.equal(shard.free_model_count, count, id);
    assert.equal(shard.has_free_models, count > 0, id);
    assert.equal(shard.all_models_free, count > 0 && count === entry.model_count, id);
    assert(!Object.hasOwn(shard, 'free'), id);
    assert(!Object.hasOwn(entry, 'free'), id);
    for (const field of ['free_until', 'has_free_models', 'free_model_count', 'all_models_free']) {
      assert.equal(index.providers[id][field], shard[field], id + ' ' + field);
    }
    same(
      entry.types,
      [
        ...new Set(
          Object.values(shard.models).flatMap((model: any) => (typeof model.type === 'string' ? [model.type] : [])),
        ),
      ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      'Index types mismatch: ' + id,
    );
    for (const model of Object.values<{ canonical_model_id?: string }>(shard.models)) {
      if (model.canonical_model_id !== undefined) {
        assert(labIds.has(model.canonical_model_id), 'Unresolved shard model link: ' + id);
      }
    }
  }
  for (const pack of '0123456789abcdef') {
    const ids = Object.keys(index.providers)
      .filter((id) => index.providers[id].pack === pack)
      .sort();
    const expected = Buffer.concat(ids.map((id) => readFileSync(join(published, 'providers', id + '.json'))));
    assert(readFileSync(join(published, 'packs', pack + '.jsonl')).equals(expected), 'Pack content mismatch: ' + pack);
  }
});
