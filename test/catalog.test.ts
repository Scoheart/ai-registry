import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { compilePublicCatalog } from '../src/public-catalog.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

const primary = {
  openrouter: {
    name: 'OpenRouter',
    api: 'https://openrouter.ai/api/v1',
    models: { 'openrouter/free': { name: 'Free Models Router', cost: { input: 0, output: 0 } } },
  },
  vercel: { name: 'Vercel AI Gateway', models: {} },
};

const overlayProviders = {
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
    openrouter: { ...primary.openrouter, doc: 'https://openrouter.ai/docs/models' },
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

test('overlay-providers.json and data/model-providers.json use the same provider map format and valid icons', () => {
  for (const rel of ['overlay-providers.json', join('data', 'model-providers.json')]) {
    const parsed = JSON.parse(readFileSync(join(repoRoot, rel), 'utf8')) as unknown;
    assert.equal(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed), true, rel);
    assert.equal(Object.hasOwn(parsed as object, 'version'), false, rel);
    assert.equal(Object.hasOwn(parsed as object, 'providers'), false, rel);
  }
  const snapshot = JSON.parse(readFileSync(join(repoRoot, 'data', 'model-providers.json'), 'utf8')) as Record<string, { icon?: string }>;
  const missing = Object.entries(snapshot)
    .filter(([, provider]) => provider.icon && !existsSync(join(repoRoot, 'icons', provider.icon)))
    .map(([id, provider]) => `${id}:${provider.icon}`);
  assert.deepEqual(missing, []);
});
