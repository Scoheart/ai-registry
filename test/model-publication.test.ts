import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compilePublicCatalog, linkedProviders } from '../src/public-catalog.ts';

test('provider access follows the final explicit free model flags without marking siblings free', () => {
  const yes = { name: 'Trial', free: true, free_conditions: 'Eligible accounts' };
  const unmarked = { name: 'Unmarked', cost: { input: 0, output: 0 } };
  const feed = compilePublicCatalog(
    {
      mixed: { name: 'Mixed', free: false, models: { trial: yes, unmarked, paid: { name: 'Paid', free: false } } },
      all: { name: 'All', models: { a: yes, b: yes } },
      tier: { name: 'Tier', free: true, models: { unmarked } },
      empty: { name: 'Empty', models: {} },
      removed: { name: 'Removed', free: false, models: { trial: yes, unmarked } },
    },
    { removed: { models: { trial: { _disabled: true } } } },
  );
  const flags = (id: string) => {
    assert(!Object.hasOwn(feed[id], 'free'));
    const { has_free_models, free_model_count, all_models_free } = feed[id];
    return [has_free_models, free_model_count, all_models_free];
  };
  assert.deepEqual(flags('mixed'), [true, 1, false]);
  assert.deepEqual(flags('all'), [true, 2, true]);
  assert.deepEqual(flags('tier'), [false, 0, false]);
  assert.deepEqual(flags('empty'), [false, 0, false]);
  assert.deepEqual(flags('removed'), [false, 0, false]);
  assert.equal(feed.mixed.models.unmarked.free, undefined);
  assert.equal(feed.mixed.models.paid.free, false);
  assert.equal(feed.mixed.models.trial.free_conditions, yes.free_conditions);
});

test('only labeled models determine the last known end of free access', () => {
  const day = { name: 'Day', free: true, free_until: '2026-12-31' };
  const early = { name: 'Early', free: true, free_until: '2027-01-01T01:00:00+08:00' };
  const feed = compilePublicCatalog(
    {
      limited: { name: 'Limited', models: { early, day } },
      open: { name: 'Open', models: { day, unbounded: { name: 'Other', free: true } } },
      tier: { name: 'Tier', free: true, models: { early, day } },
      longer: { name: 'Longer', free: true, free_until: '2027-02-01', models: { early, day } },
      shorter: { name: 'Shorter', free: true, free_until: '2026-12-01', models: { early, day } },
      unlabeled: { name: 'Unknown', models: { 'test:free': { name: 'Free', cost: { input: 0, output: 0 } } } },
    },
    {},
  );
  assert.equal(feed.limited.free_until, day.free_until);
  assert.equal(feed.open.free_until, undefined);
  assert.equal(feed.tier.free_until, day.free_until);
  assert.equal(feed.longer.free_until, day.free_until);
  assert.equal(feed.shorter.free_until, day.free_until);
  assert.equal(feed.unlabeled.free_model_count, 0);
  assert.equal(feed.unlabeled.free, undefined);
});

test('public identity links prefer local review and never expose dangling or private upstream fields', () => {
  const bases = { 'lab/a': { name: 'A' }, 'lab/b': { name: 'B' } };
  const primary = {
    host: {
      name: 'Host',
      models: {
        direct: { name: 'Direct', canonical_model_id: 'lab/a', env: ['EXAMPLE_ENV'] },
        changed: { name: 'Old', canonical_model_id: 'lab/b' },
        unresolved: { name: 'Unknown', canonical_model_id: 'lab/absent' },
        hidden: { name: 'Hidden', canonical_model_id: 'lab/b' },
      },
    },
  };
  const overlay = {
    host: {
      models: {
        changed: { name: 'Custom', free: false, cost: { output: 0 } },
        hidden: { _disabled: true },
        added: { name: 'New', free_conditions: 'Eligible accounts' },
      },
    },
  };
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
