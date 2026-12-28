import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CatalogOverlayMap } from '../src/compile.ts';
import { verifyModelEvidence } from '../src/model-evidence.ts';

const base = 'https://api.example.com/v1';
const listing = `${base}/models`;
const docs = 'https://docs.example.com/api';
const model = 'Org/Exact-Model';
const document = `<p>POST <code>${base}/chat/completions</code></p><pre>{"model": "${model}"}</pre>`;
const submission = (sources: string[] = [docs], patch: Partial<CatalogOverlayMap[string]> = {}) => ({
  sources,
  patch: {
    api: base,
    connections: [{ protocol: 'openai-compatible' as const, base_url: base, auth_required: true }],
    models: { [model]: { name: 'Exact Model' } },
    ...patch,
  },
});
const verify = (input: { sources: string[]; patch: CatalogOverlayMap[string] }, pages: Record<string, string>) =>
  verifyModelEvidence(input, { read: async (url) => pages[url.href] ?? null });

test('accepts authenticated model providers based on an official inference example and the exact ID', async () => {
  assert.deepEqual(await verify(submission(), { [docs]: document }), [docs]);
});

test('accepts official docs for an authenticated inference service on the llm subdomain', async () => {
  const llm = 'https://llm.example.com/v1';
  const connections = [{ protocol: 'openai-compatible' as const, base_url: llm, auth_required: true }];
  assert.deepEqual(
    await verify(submission([docs], { api: llm, connections }), {
      [docs]: document.replace(base, llm),
    }),
    [docs],
  );
});

test('keeps public model-list verification, and preserves case-sensitive IDs', async () => {
  const list = (id: string) => JSON.stringify({ object: 'list', data: [{ id, object: 'model' }] });
  assert.deepEqual(await verify(submission(), { [listing]: list(model) }), [listing, docs]);
  assert.equal(await verify(submission(), { [listing]: list(model.toLowerCase()) }), null);
});

test('rejects search endpoints, model substrings, a provider with no models and unrelated source sites', async () => {
  assert.equal(await verify(submission(), { [docs]: document.replace('/chat/completions', '/search') }), null);
  assert.equal(await verify(submission(), { [docs]: document.replace(model, model + '-new') }), null);
  assert.equal(await verify(submission([docs], { models: {} }), { [docs]: document }), null);
  const external = 'https://docs.unrelated.com/api';
  assert.equal(await verify(submission([external]), { [external]: document }), null);
});

test('checks every API destination and refuses private or credential-bearing evidence', async () => {
  const extra = {
    protocol: 'openai-compatible' as const,
    base_url: 'https://other.example.com/v1',
    auth_required: true,
  };
  const connections = [...(submission().patch.connections ?? []), extra];
  assert.equal(await verify(submission([docs], { connections }), { [docs]: document }), null);
  assert.equal(await verify(submission([docs + '?key=secret']), { [docs + '?key=secret']: document }), null);
  assert.equal(await verify(submission([docs], { api: 'https://127.0.0.1' }), { [docs]: document }), null);
});
