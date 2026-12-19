import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compilePublicCatalog, linkedProviders } from '../src/public-catalog.ts';

test('public identity links prefer local review and never expose dangling or private upstream fields', () => {
  const bases = { 'lab/a': { name: 'A' }, 'lab/b': { name: 'B' } };
  const primary = { host: { name: 'Host', models: {
    direct: { name: 'Direct', canonical_model_id: 'lab/a', env: ['EXAMPLE_ENV'] },
    changed: { name: 'Old', canonical_model_id: 'lab/b' },
    unresolved: { name: 'Unknown', canonical_model_id: 'lab/absent' },
    hidden: { name: 'Hidden', canonical_model_id: 'lab/b' },
  } } };
  const overlay = { host: { models: {
    changed: { name: 'Custom', free: false, cost: { output: 0 } },
    hidden: { _disabled: true },
    added: { name: 'New', free_conditions: 'Eligible accounts' },
  } } };
  const feed = compilePublicCatalog(primary, overlay);
  const providers = linkedProviders(primary, feed, bases, { host: { changed: 'lab/a', added: 'lab/b' } });
  const deployed = providers.host.models;
  assert.equal(deployed.direct.canonical_model_id, 'lab/a');
  assert.equal(deployed.changed.canonical_model_id, 'lab/a');
  assert.equal(deployed.added.canonical_model_id, 'lab/b');
  assert.equal(deployed.unresolved.canonical_model_id, undefined);
  assert(!('hidden' in deployed));
  assert(!JSON.stringify(providers).includes('EXAMPLE_ENV'));
  for (const [id, model] of Object.entries(deployed)) {
    const { canonical_model_id, ...published } = model;
    assert.deepEqual(published, feed.host.models[id]);
    assert(!('canonical_model_id' in feed.host.models[id]));
  }
});
