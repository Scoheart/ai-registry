import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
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
  assert.throws(() => compilePublicCatalog(primary, { openrouter: { api: 'https://user:placeholder@example.com/v1' } }), /credentials/);
  assert.throws(() => compilePublicCatalog(primary, { openrouter: { api_key_url: 'https://user:placeholder@example.com/keys' } }), /credentials/);
  const feed = compilePublicCatalog(primary, { openrouter: { owner_id: 'fixture', credential_id: 'fixture' } });
  assert.equal(Object.hasOwn(feed.openrouter, 'owner_id'), false);
  assert.equal(Object.hasOwn(feed.openrouter, 'credential_id'), false);
});

test('materializes protocol routes for supported Models.dev SDKs', () => {
  const feed = compilePublicCatalog({
    ...primary,
    anthropic: { name: 'Anthropic', npm: '@ai-sdk/anthropic', models: {} },
    'example-chat': { name: 'Example Chat', npm: '@ai-sdk/openai-compatible', api: 'https://api.example.com/v1', models: {} },
    'unsupported-sdk': { name: 'Unknown SDK', npm: '@example/sdk', models: {} },
  }, {});
  assert.deepEqual(feed.anthropic.connections, [
    { protocol: 'anthropic', base_url: 'https://api.anthropic.com/v1', auth_required: true },
  ]);
  assert.deepEqual(feed['example-chat'].connections, [
    { protocol: 'openai-compatible', base_url: 'https://api.example.com/v1', auth_required: true },
  ]);
  assert.equal(feed['unsupported-sdk'].connections, undefined);
});

test('tenant placeholders never become callable default endpoints', () => {
  const feed = compilePublicCatalog({
    ...primary,
    'tenant-gateway': {
      name: 'Tenant Gateway',
      api: 'https://api.example.com/teams/%3Ctenant%3E/v1',
      npm: '@ai-sdk/openai-compatible',
      models: {},
    },
  }, {});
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
  const files = (path: string) => readdirSync(join(repoRoot, path)).filter(name => !name.startsWith('.')).sort();
  assert.deepEqual(files('data'), ['agents', 'mcps', 'models']);
  assert.deepEqual(files('data/agents'), ['offers']);
  assert.deepEqual(files('data/mcps'), ['offers', 'servers.json']);
  assert.deepEqual(files('data/models'), ['icons', 'offers', 'overlay-providers.json']);
  assert.deepEqual(files('dist'), ['agents', 'mcps', 'models']);
  assert.deepEqual(files('dist/agents'), ['offers.json', 'offers.json.sha256']);
  assert.deepEqual(files('dist/mcps'), ['offers.json', 'offers.json.sha256', 'servers.json', 'servers.json.sha256']);
  assert.deepEqual(files('dist/models'), ['icons', 'icons.sha256', 'model-providers.json', 'model-providers.json.sha256', 'offers.json', 'offers.json.sha256']);
  assert(!files('.').includes('icons'));
  assert(!files('.').includes('overlay-providers.json'));
});

test('publishes a checked model snapshot and every referenced source icon', () => {
  for (const rel of ['data/models/overlay-providers.json', 'dist/models/model-providers.json']) {
    const parsed = JSON.parse(readFileSync(join(repoRoot, rel), 'utf8')) as unknown;
    assert.equal(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed), true, rel);
    assert.equal(Object.hasOwn(parsed as object, 'version'), false, rel);
    assert.equal(Object.hasOwn(parsed as object, 'providers'), false, rel);
  }
  const published = join(repoRoot, 'dist', 'models');
  const snapshotBytes = readFileSync(join(published, 'model-providers.json'));
  const sha = createHash('sha256').update(snapshotBytes).digest('hex') + '\n';
  assert.equal(readFileSync(join(published, 'model-providers.json.sha256'), 'utf8'), sha);
  const snapshot = JSON.parse(snapshotBytes.toString('utf8')) as Record<string, { icon?: string }>;
  const icons = [...new Set(Object.values(snapshot).flatMap(provider => provider.icon ? [provider.icon] : []))].sort();
  assert.deepEqual(readdirSync(join(published, 'icons')).sort(), icons);
  const manifest = icons.map(icon => {
    const iconBytes = readFileSync(join(published, 'icons', icon));
    assert.deepEqual(iconBytes, readFileSync(join(repoRoot, 'data', 'models', 'icons', icon)), icon);
    return `${createHash('sha256').update(iconBytes).digest('hex')}  ${icon}\n`;
  }).join('');
  assert.equal(readFileSync(join(published, 'icons.sha256'), 'utf8'), manifest);
});

test('provider retirement warns but does not stop publication', () => {
  const previous = compilePublicCatalog({
    ...primary,
    'hetzner-experiments': { name: 'Hetzner Experiments', models: { preview: { name: 'Preview' } } },
  }, overlayProviders);
  const next = compilePublicCatalog({ vercel: primary.vercel }, overlayProviders);
  assert.deepEqual(checkSnapshot(previous, next, {}).warnings.sort(), [
    'at least 10% of models removed',
    'hetzner-experiments lost 1/1 models',
    'openrouter disappeared',
  ]);
  assert.deepEqual(checkSnapshot(previous, next, {
    openrouter: { _disabled: true }, 'hetzner-experiments': { _disabled: true },
  }).warnings, []);
});

test('model loss, route changes and lost base prices warn without blocking publication', () => {
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i), { name: String(i), cost: { input: 1, output: 2 } }]));
  const previous = compilePublicCatalog({ sample: { name: 'Sample', models: many, npm: '@ai-sdk/openai', api: 'https://a.example.com' } }, {});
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
  const compile = (tiers: unknown[]) => compilePublicCatalog({ p: { name: 'P', models: { m: {
    name: 'M', cost: { input: 1, output: 2, tiers, context_over_200k: { input: 3, output: 6 } },
    limit: { context: 100, output: 500, input: 0 },
  } } } }, {});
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
  const result = compilePublicCatalog({ sample: {
    name: 'Sample', api: 'https://example.com/v1', doc: 'https://example.com/docs?access_token=placeholder',
    api_key_url: 'https://example.com/keys?%74oken=fixture', models: { m: { name: 'M' } },
  } }, {});
  assert.equal(result.sample.doc, undefined);
  assert.equal(result.sample.api_key_url, undefined);
  assert.equal(result.sample.models_url, undefined);
  assert.equal(compilePublicCatalog(primary, { openrouter: {
    models_url: 'https://openrouter.ai/docs/api-reference/models',
  } }).openrouter.models_url, undefined);
});

test('changing origin drops inherited provider terms and stale list URLs', () => {
  const feed = compilePublicCatalog({ x: { name: 'X', free: true, free_until: '2027-01-01',
    api: 'https://a.example.com', npm: '@ai-sdk/openai', models_url: 'https://a.example.com/v1/models',
    models: { m: { name: 'M', free: true, cost: { input: 1, output: 2 } } } } },
  { x: { api: 'https://b.example.com/v1' } });
  assert.equal(feed.x.free, undefined);
  assert.equal(feed.x.free_until, undefined);
  assert.equal(feed.x.models_url, 'https://b.example.com/v1/models');
  assert.equal(feed.x.models.m.cost, undefined);
});
