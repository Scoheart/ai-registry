import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compilePublicCatalog } from '../src/public-catalog.ts';

const primary = {
  openrouter: {
    name: 'OpenRouter',
    api: 'https://openrouter.ai/api/v1',
    models: { 'openrouter/free': { name: 'Free Models Router', cost: { input: 0, output: 0 } } },
  },
  vercel: { name: 'Vercel AI Gateway', models: {} },
};

const arca = {
  version: 1,
  providers: [
    { id: 'teleai', name: 'TeleAI', protocol: 'openai-responses', base_url: 'https://api-maas.teleai.com.cn/v1' },
    { id: 'vercel-ai-gateway', name: 'Vercel AI Gateway', protocol: 'openai-compatible', base_url: 'https://ai-gateway.vercel.sh/v1' },
    { id: 'local-template', name: 'Local template', protocol: 'openai-compatible', base_url: 'http://127.0.0.1:11434/v1' },
  ],
};

test('retains Arca providers and exact model IDs in a Models.dev feed', () => {
  const feed = compilePublicCatalog(primary, { openrouter: { models: { 'openrouter/free': { free: true } } } }, arca);
  assert.equal(feed.openrouter.models['openrouter/free'].id, 'openrouter/free');
  assert.equal(feed.openrouter.models['openrouter/free'].free, true);
  assert.deepEqual(feed.openrouter.models['openrouter/free'].cost, { input: 0, output: 0 });
  assert.equal(feed.teleai.connections?.[0].protocol, 'openai-responses');
  assert.deepEqual(feed.vercel.aliases, ['vercel-ai-gateway']);
  assert.equal(feed['local-template'].connections?.[0].base_url, null);
});

test('preserves an overlay model added to an Arca-only provider', () => {
  const feed = compilePublicCatalog(primary, {
    teleai: { models: { 'synthetic-preview': { name: 'Preview', free: true } } },
  }, arca);
  assert.equal(feed.teleai.models['synthetic-preview'].id, 'synthetic-preview');
  assert.equal(feed.teleai.name, 'TeleAI');
  assert.equal(feed.teleai.connections?.[0].protocol, 'openai-responses');
});

test('a disabled canonical provider is not reintroduced under its Arca alias', () => {
  const feed = compilePublicCatalog(primary, { vercel: { _disabled: true } }, arca);
  assert.equal(Object.hasOwn(feed, 'vercel'), false);
  assert.equal(Object.hasOwn(feed, 'vercel-ai-gateway'), false);
});

test('rejects endpoint credentials and excludes account metadata', () => {
  assert.throws(() => compilePublicCatalog(primary, { openrouter: { api: 'https://user:placeholder@example.com/v1' } }, arca), /credentials/);
  const feed = compilePublicCatalog(primary, { openrouter: { owner_id: 'fixture', credential_id: 'fixture' } }, arca);
  assert.equal(Object.hasOwn(feed.openrouter, 'owner_id'), false);
  assert.equal(Object.hasOwn(feed.openrouter, 'credential_id'), false);
});
