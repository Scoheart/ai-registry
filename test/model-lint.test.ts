import assert from 'node:assert/strict';
import { test } from 'node:test';

import { providersDir } from '../scripts/paths.ts';
import { lintModelOverlay } from '../src/model-lint.ts';
import { parseSource, readModelOverlay } from '../src/model-source.ts';
import { AuthoredModelV2, LabModelV2 } from '../src/models-dev/schema-v2.ts';

const good = {
  example: {
    id: 'example',
    name: 'Example API',
    doc: 'https://example.com/docs',
    connections: [{ protocol: 'openai-compatible', base_url: 'https://api.example.com/v1', auth_required: false }],
    models: {
      'Org/Example Model:free': {
        name: 'Example',
        limit: { context: 32000, output: 1024 },
        cost: { input: 0, output: 0 },
      },
    },
  },
};

test('the shipped overlay and exact, case-sensitive model IDs pass lint', () => {
  assert(Object.keys(readModelOverlay(providersDir)).length > 0);
  assert.equal(lintModelOverlay(good).example.models?.['Org/Example Model:free']?.name, 'Example');
});

test('duplicate provider fields and model IDs fail during TOML parsing', () => {
  for (const text of ['schema = 2\nname = "A"\nname = "B"', 'schema = 2\n[limit]\ncontext = 1\ncontext = 2']) {
    assert.throws(() => parseSource(text, 'example.toml'), /duplicate key.*example.toml/i);
  }
});

test('model lint reports malformed IDs, settings, limits and prices at their source paths', () => {
  const bad = structuredClone(good);
  Object.assign(bad.example.models['Org/Example Model:free'], {
    id: 'other-model',
    attachment_typo: true,
    cost: { input: '0', output: -1 },
    limit: { context: 100, output: 200 },
  });
  assert.throws(
    () => lintModelOverlay(bad),
    (error: Error) => {
      assert.match(error.message, /Org\/Example Model:free.*id/);
      assert.match(error.message, /attachment_typo/);
      assert.match(error.message, /cost/);
      assert.match(error.message, /limit/);
      return true;
    },
  );
});

test('credential-bearing URLs and private connection hosts fail without exposing the values', () => {
  const bad = {
    example: {
      ...good.example,
      api_key_url: 'https://example.com/keys?api_key=synthetic-sensitive-value',
      connections: [{ protocol: 'openai-compatible', base_url: 'https://10.3.2.1/v1' }],
    },
  };
  assert.throws(
    () => lintModelOverlay(bad),
    (error: Error) => {
      assert.match(error.message, /credential/i);
      assert.match(error.message, /connections/);
      assert.doesNotMatch(error.message, /synthetic-sensitive-value/);
      return true;
    },
  );
});

test('documentation and OpenAPI schemas cannot masquerade as model endpoints', () => {
  const source = 'https://example.com/openapi.json';
  const bad = { example: { ...good.example, api: source, models_url: source, doc: source } };
  assert.throws(
    () => lintModelOverlay(bad),
    (error: Error) => {
      assert.match(error.message, /api.*documentation/i);
      assert.match(error.message, /models_url.*documentation/i);
      return true;
    },
  );
  assert.doesNotThrow(() => lintModelOverlay({ example: { ...good.example, doc: source } }));
});

test('fails on misspelled connection options, ambiguous aliases and HTML documentation paths', () => {
  assert.throws(() =>
    lintModelOverlay({
      sample: { name: 'Sample', connections: [{ ...good.example.connections[0], auth_requred: false }] },
    }),
  );
  assert.throws(() => lintModelOverlay({ ...good, second: { name: 'Second', aliases: ['example'] } }), /alias/);
  for (const path of ['/docs/models', '/docs/api-reference/models']) {
    assert.throws(
      () => lintModelOverlay({ sample: { name: 'Sample', models_url: 'https://example.com' + path } }),
      /documentation/,
    );
  }
});

test('lab and provider definitions use the official v2 model shapes', () => {
  const lab = {
    id: 'example/model',
    name: 'Model',
    description: 'Example model',
    open_weights: false,
    release_date: '2026-01-01',
    modalities: { input: ['text'], output: ['text'] },
    capabilities: {
      tools: { supported: false },
      reasoning: { supported: false },
      temperature: false,
      top_p: false,
      top_k: false,
    },
    limit: { context: 32000, output: 1024 },
  };
  assert.equal(LabModelV2.safeParse(lab).success, true);
  const deployment = {
    id: 'model',
    name: 'Model',
    capabilities: { tools: { supported: true } },
    cost: { text: { input: { price: 0 }, output: { price: 1 } } },
  };
  assert.equal(AuthoredModelV2.safeParse(deployment).success, true);
  assert.equal(AuthoredModelV2.safeParse({ ...deployment, cost: { input: 0, output: 1 } }).success, false);
  assert.equal(LabModelV2.safeParse({ ...lab, free: true }).success, false);
});
