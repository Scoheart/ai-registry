import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareModelSubmission } from '../src/model-submission.ts';

const original = JSON.stringify({
  example: { name: 'Example', doc: 'https://example.com/docs', models: {
    'example/keep': { name: 'Keep' },
    'example/change': { name: 'Change', limit: { context: 32000, output: 1000 } },
  } },
  unrelated: { name: 'Unrelated' },
}, null, 2) + '\n';
const draft = {
  provider_id: 'example', sources: ['https://example.com/models'],
  patch: { models: { 'example/change': { name: 'Change', limit: { output: 2000 } } } },
};

test('provider submissions preserve sibling providers, models and unspecified limits', () => {
  const result = prepareModelSubmission(original, draft);
  const output = JSON.parse(result.overlay);
  assert.deepEqual(output.example.models['example/change'].limit, { context: 32000, output: 2000 });
  assert.equal(output.example.models['example/keep'].name, 'Keep');
  assert.deepEqual(output.unrelated, { name: 'Unrelated' });
  assert.equal(prepareModelSubmission(result.overlay, draft).overlay, result.overlay);
});

test('provider submission rejects missing public sources and invalid model changes', () => {
  assert.throws(() => prepareModelSubmission(original, { ...draft, sources: [] }), /source/i);
  assert.throws(() => prepareModelSubmission(original, { ...draft, sources: ['https://10.0.0.1/models'] }), /source/i);
  assert.throws(() => prepareModelSubmission(original, { ...draft, patch: { models: { typo: { id: 'different' } } } }), /id must match/i);
});

test('model submissions preserve registered routes and provider documentation', () => {
  const openai = { protocol: 'openai-compatible', base_url: 'https://example.com/v1', auth_required: true };
  const anthropic = { protocol: 'anthropic', base_url: 'https://example.com/anthropic/v1', auth_required: true };
  const responses = { protocol: 'openai-responses', base_url: 'https://example.com/v1', auth_required: true };
  const prior = JSON.parse(original);
  prior.example.connections = [{ ...openai, catalog_pricing: false }, anthropic];
  const updated = JSON.parse(prepareModelSubmission(JSON.stringify(prior), {
    ...draft,
    patch: { ...draft.patch, doc: 'https://example.net/third-party-guide', connections: [openai, responses] },
  }).overlay).example;
  assert.deepEqual(updated.connections, [...prior.example.connections, responses]);
  assert.equal(updated.doc, prior.example.doc);
  assert.equal(updated.models['example/change'].limit.output, 2000);
});

test('submitting an established provider alias updates its canonical entry', () => {
  const prior = JSON.parse(original);
  prior.example.aliases = ['example.com'];
  const result = prepareModelSubmission(JSON.stringify(prior), {
    ...draft,
    provider_id: 'example.com',
    patch: { name: 'Example', models: { 'example/new': { name: 'New' } } },
  });
  const updated = JSON.parse(result.overlay);
  assert.equal(result.id, 'example');
  assert.equal(updated.example.models['example/new'].name, 'New');
  assert.equal(updated['example.com'], undefined);
});

test('submissions respect previous identities, explicit protocols and reviewed exclusions', () => {
  const patch = { name: 'New', api: 'https://example.com/v1', models: { a: { name: 'A' } } };
  assert.throws(() => prepareModelSubmission(original, { ...draft, provider_id: 'new', patch }), /explicit protocol/);
  const current = JSON.stringify({ sample: { name: 'Sample', aliases: ['old'], models: { x: { _disabled: true } } } });
  const update = prepareModelSubmission(current, { ...draft, provider_id: 'old', patch: { id: 'old', models: patch.models } });
  assert.equal(JSON.parse(update.overlay).sample.id, 'sample');
  assert.throws(() => prepareModelSubmission(current, { ...draft, provider_id: 'old', patch: {
    models: { x: { name: 'X', _disabled: false } },
  } }), /exclusion/);
});
