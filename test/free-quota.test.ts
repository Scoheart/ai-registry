import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validQuota, validModelQuotas } from '../src/free-quota.ts';
import { applyQuotas } from '../src/quota-source.ts';
const rule = {
  status: 'verified',
  pool: 'daily',
  benefit: 'allowance',
  overage: 'reject',
  source: 'https://example.org/info',
  checked_at: '2026-12-31',
  plans: [
    {
      id: 'free',
      limits: [{ unit: 'tokens', amount: 500000, period: 'day', scope: 'account', reset: 'calendar', timezone: 'UTC' }],
    },
  ],
};
test('validates pool targets, plan alternatives and evidence boundaries', () => {
  const feed = {
    demo: {
      name: 'demo',
      models: { a: { name: 'A', free: true }, b: { name: 'B', free: true }, paid: { name: 'paid' } },
    },
  };
  const entry = { model_ids: ['a', 'b'], ...rule };
  applyQuotas(feed, 'demo', [entry]);
  assert.ok(validModelQuotas(feed.demo.models));
  assert.throws(() => applyQuotas(feed, 'demo', [entry, entry]));
  for (const id of ['missing', 'paid']) assert.throws(() => applyQuotas(feed, 'demo', [{ ...entry, model_ids: [id] }]));
  for (const patch of [
    { plans: [] },
    { plans: [...rule.plans, ...rule.plans] },
    { balance: 99 },
    { source: 'https://foo.test/?key=abc' },
    { checked_at: '2026-02-30' },
  ])
    assert.ok(!validQuota({ ...rule, ...patch }));
  for (const patch of [{ timezone: 'Not/Here' }, { amount: -1 }, { scope: 'bogus' }, { amount: 1.5 }])
    assert.ok(!validQuota({ ...rule, plans: [{ id: 'free', limits: [{ ...rule.plans[0].limits[0], ...patch }] }] }));
});
test('keeps unquantified credits distinct from zero and validates trial duration', () => {
  const q = {
    ...rule,
    status: 'documented',
    benefit: 'trial',
    plans: [
      {
        id: 'trial',
        valid_days: 30,
        limits: [{ amount: 'undisclosed', unit: 'credits', scope: 'account', period: 'once' }],
      },
    ],
  };
  assert.ok(validQuota(q));
  assert.ok(!validQuota({ ...q, status: 'verified' }));
  assert.ok(!validQuota({ ...q, plans: [{ ...q.plans[0], valid_days: 0 }] }));
});
