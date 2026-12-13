import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lintModelOverlay } from '../src/model-lint.ts';

const good = {
  example: {
    id: 'example', name: 'Example API', doc: 'https://example.com/docs',
    connections: [{ protocol: 'openai-compatible', base_url: 'https://api.example.com/v1', auth_required: false }],
    models: { 'Org/Example Model:free': { name: 'Example', limit: { context: 32000, output: 1024 }, cost: { input: 0, output: 0 } } },
  },
};

test('the shipped overlay and exact, case-sensitive model IDs pass lint', () => {
  assert(Object.keys(lintModelOverlay(readFileSync(new URL('../data/models/overlay-providers.json', import.meta.url), 'utf8'))).length > 0);
  assert.equal(lintModelOverlay(JSON.stringify(good)).example.models?.['Org/Example Model:free']?.name, 'Example');
});

test('duplicate provider and model keys fail before JSON can overwrite either value', () => {
  assert.throws(() => lintModelOverlay('{"example":{"name":"First"},"example":{"name":"Last"}}'), /duplicate key/i);
  assert.throws(() => lintModelOverlay('{"example":{"name":"API","models":{"exact":{},"exact":{}}}}'), /duplicate key.*exact/i);
});

test('model lint reports malformed IDs, settings, limits and prices at their source paths', () => {
  const bad = structuredClone(good);
  Object.assign(bad.example.models['Org/Example Model:free'], {
    id: 'other-model', attachment_typo: true, cost: { input: '0', output: -1 }, limit: { context: 100, output: 200 },
  });
  assert.throws(() => lintModelOverlay(JSON.stringify(bad)), (error: Error) => {
    assert.match(error.message, /Org\/Example Model:free.*id/);
    assert.match(error.message, /attachment_typo/);
    assert.match(error.message, /cost/);
    assert.match(error.message, /limit/);
    return true;
  });
});

test('credential-bearing URLs and private connection hosts fail without exposing the values', () => {
  const bad = { example: { ...good.example, api_key_url: 'https://example.com/keys?api_key=synthetic-sensitive-value',
    connections: [{ protocol: 'openai-compatible', base_url: 'https://10.3.2.1/v1' }],
  } };
  assert.throws(() => lintModelOverlay(JSON.stringify(bad)), (error: Error) => {
    assert.match(error.message, /credential/i);
    assert.match(error.message, /connections/);
    assert.doesNotMatch(error.message, /synthetic-sensitive-value/);
    return true;
  });
});

test('documentation and OpenAPI schemas cannot masquerade as model endpoints', () => {
  const source = 'https://example.com/openapi.json';
  const bad = { example: { ...good.example, api: source, models_url: source, doc: source } };
  assert.throws(() => lintModelOverlay(JSON.stringify(bad)), (error: Error) => {
    assert.match(error.message, /api.*documentation/i);
    assert.match(error.message, /models_url.*documentation/i);
    return true;
  });
  assert.doesNotThrow(() => lintModelOverlay(JSON.stringify({ example: { ...good.example, doc: source } })));
});

test('fails on misspelled connection options, ambiguous aliases and HTML documentation paths', () => {
  assert.throws(() => lintModelOverlay(JSON.stringify({ sample: { name: 'Sample',
    connections: [{ ...good.example.connections[0], auth_requred: false }] } })));
  assert.throws(() => lintModelOverlay(JSON.stringify({ ...good, second: { name: 'Second', aliases: ['example'] } })), /alias/);
  for (const path of ['/docs/models', '/docs/api-reference/models']) {
    assert.throws(() => lintModelOverlay(JSON.stringify({ sample: { name: 'Sample', models_url: 'https://example.com' + path } })), /documentation/);
  }
});
