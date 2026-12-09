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
