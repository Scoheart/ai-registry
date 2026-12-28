import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CatalogOverlayMap } from '../src/compile.ts';
import { prepareModelSubmission } from '../src/model-submission.ts';

const original: CatalogOverlayMap = {
  example: {
    name: 'Example',
    doc: 'https://example.com/docs',
    models: {
      'example/keep': { name: 'Keep' },
      'example/change': { name: 'Change', limit: { context: 32000, output: 1000 } },
    },
  },
  unrelated: { name: 'Unrelated' },
};
const draft = {
  provider_id: 'example',
  sources: ['https://example.com/models'],
  patch: { models: { 'example/change': { name: 'Change', limit: { output: 2000 } } } },
};

test('provider submissions preserve sibling providers, models and unspecified limits', () => {
  const result = prepareModelSubmission(original, draft);
  const output = result.overlay;
  assert.deepEqual(output.example.models!['example/change'].limit, { context: 32000, output: 2000 });
  assert.equal(output.example.models!['example/keep'].name, 'Keep');
  assert.deepEqual(output.unrelated, { name: 'Unrelated' });
  assert.deepEqual(prepareModelSubmission(result.overlay, draft).overlay, result.overlay);
});

test('provider submission rejects missing public sources and invalid model changes', () => {
  assert.throws(() => prepareModelSubmission(original, { ...draft, sources: [] }), /source/i);
  assert.throws(() => prepareModelSubmission(original, { ...draft, sources: ['https://10.0.0.1/models'] }), /source/i);
  assert.throws(
    () => prepareModelSubmission(original, { ...draft, patch: { models: { typo: { id: 'different' } } } }),
    /id must match/i,
  );
});

test('model submissions preserve registered routes and provider documentation', () => {
  const openai = { protocol: 'openai-compatible' as const, base_url: 'https://example.com/v1', auth_required: true };
  const anthropic = {
    protocol: 'anthropic' as const,
    base_url: 'https://example.com/anthropic/v1',
    auth_required: true,
  };
  const responses = { protocol: 'openai-responses' as const, base_url: 'https://example.com/v1', auth_required: true };
  const prior = structuredClone(original);
  prior.example.connections = [{ ...openai, catalog_pricing: false as const }, anthropic];
  const updated = prepareModelSubmission(prior, {
    ...draft,
    patch: { ...draft.patch, doc: 'https://example.net/third-party-guide', connections: [openai, responses] },
  }).overlay.example;
  assert.deepEqual(updated.connections, [...prior.example.connections, responses]);
  assert.equal(updated.doc, prior.example.doc);
  assert.equal(updated.models!['example/change'].limit!.output, 2000);
});

test('submitting an established provider alias updates its canonical entry', () => {
  const prior = structuredClone(original);
  prior.example.aliases = ['example.com'];
  const result = prepareModelSubmission(prior, {
    ...draft,
    provider_id: 'example.com',
    patch: { name: 'Example', models: { 'example/new': { name: 'New' } } },
  });
  const updated = result.overlay;
  assert.equal(result.id, 'example');
  assert.equal(updated.example.models!['example/new'].name, 'New');
  assert.equal(updated['example.com'], undefined);
});

test('submissions respect previous identities, explicit protocols and reviewed exclusions', () => {
  const patch = { name: 'New', api: 'https://example.com/v1', models: { a: { name: 'A' } } };
  assert.throws(() => prepareModelSubmission(original, { ...draft, provider_id: 'new', patch }), /explicit protocol/);
  const current = { sample: { name: 'Sample', aliases: ['old'], models: { x: { _disabled: true } } } };
  const update = prepareModelSubmission(current, {
    ...draft,
    provider_id: 'old',
    patch: { id: 'old', models: patch.models },
  });
  assert.equal(update.overlay.sample.id, 'sample');
  assert.throws(
    () =>
      prepareModelSubmission(current, {
        ...draft,
        provider_id: 'old',
        patch: {
          models: { x: { name: 'X', _disabled: false } },
        },
      }),
    /exclusion/,
  );
});

test('submissions preserve reviewed deployment overrides, omissions and their canonical identity', () => {
  const bases = { 'lab/a': { name: 'Lab A', limit: { context: 100, output: 20 }, reasoning: true } };
  const model = { base_model: 'lab/a', base_model_omit: ['limit.output'], reasoning: false, cost: { input: 0 } };
  const request = { ...draft, patch: { models: { hosted: model } } };
  const added = prepareModelSubmission(original, request, { bases, links: {} });
  assert.deepEqual(added.overlay.example.models?.hosted, {
    name: 'Lab A',
    limit: { context: 100 },
    reasoning: false,
    cost: { input: 0 },
  });
  const context = { bases, links: { example: added.links } };
  assert.equal(added.links.hosted, 'lab/a');
  assert.deepEqual(prepareModelSubmission(added.overlay, request, context).overlay, added.overlay);
  const update = (fields: object) =>
    prepareModelSubmission(
      added.overlay,
      {
        ...draft,
        patch: { models: { hosted: fields } },
      },
      context,
    );
  const edited = update({ base_model: 'lab/a', cost: { output: 5 } });
  assert.deepEqual(edited.overlay.example.models?.hosted, {
    name: 'Lab A',
    limit: { context: 100 },
    reasoning: false,
    cost: { input: 0, output: 5 },
  });
  assert.equal(edited.links.hosted, 'lab/a');
  assert.throws(() => update({ base_model: 'lab/b' }), /existing base/);
  assert.throws(() => update({ base_model: 'lab/a', base_model_omit: ['reasoning'] }), /omitted/);
  assert.throws(() => prepareModelSubmission(original, request), /Unknown base/);
});
