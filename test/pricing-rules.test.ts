import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

type PricingBand = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  writeBySeconds: Record<string, number>;
};

type PricingRule = PricingBand & {
  source: string;
  tiers?: ({ above: number } & PricingBand)[];
  serviceTiers?: Record<string, PricingBand & { tiers: ({ above: number } & PricingBand)[] }>;
};

const pricing = JSON.parse(await readFile(new URL('../data/models/pricing-rules.json', import.meta.url), 'utf8')) as {
  version: number;
  rules: Record<string, PricingRule>;
};
const openAiSource = 'https://developers.openai.com/api/docs/pricing';
const claudeSource = 'https://platform.claude.com/docs/en/about-claude/pricing';
const openAiModels: Record<string, [readonly number[], readonly number[]]> = {
  'openai/gpt-6-luna': [
    [0.1, 0.5, 0.01, 0.125, 0.25],
    [0.2, 0.75, 0.02, 0.25, 0.5],
  ],
  'openai/gpt-6.3-astra': [
    [8, 40, 0.4, 10, 20],
    [16, 60, 0.8, 20, 40],
  ],
  'openai/gpt-6.2-sol': [
    [2, 10, 0.1, 2.5, 5],
    [4, 15, 0.2, 5, 10],
  ],
  'openai/gpt-6.1-terra': [
    [1, 5, 0.05, 1.25, 2.5],
    [2, 7.5, 0.1, 2.5, 5],
  ],
};

function assertBand(rule: PricingBand, prices: readonly number[]) {
  const [input, output, cacheRead, write30m, write12h] = prices;
  assert.deepEqual(
    {
      input: rule.input,
      output: rule.output,
      cacheRead: rule.cacheRead,
      cacheWrite: rule.cacheWrite,
      writeBySeconds: rule.writeBySeconds,
    },
    {
      input,
      output,
      cacheRead,
      cacheWrite: write30m,
      writeBySeconds: { '1800': write30m, '43200': write12h },
    },
  );
}

test('pricing rules publish the specified standard and >272K OpenAI prices, with exact doubled priority/fast prices', () => {
  assert.equal(pricing.version, 1);
  assert.deepEqual(
    Object.keys(pricing.rules).sort(),
    [...Object.keys(openAiModels), 'anthropic/claude-haiku-4-5'].sort(),
  );

  for (const [id, [standard, long]] of Object.entries(openAiModels)) {
    const rule = pricing.rules[id];
    assert.equal(rule.source, openAiSource);
    assertBand(rule, standard);
    assert.deepEqual(rule.tiers, [
      {
        above: 272000,
        input: long[0],
        output: long[1],
        cacheRead: long[2],
        cacheWrite: long[3],
        writeBySeconds: { '1800': long[3], '43200': long[4] },
      },
    ]);
    assert.deepEqual(Object.keys(rule.serviceTiers ?? {}).sort(), ['fast', 'priority']);

    for (const serviceTier of Object.values(rule.serviceTiers!)) {
      assertBand(
        serviceTier,
        standard.map((value) => value * 2),
      );
      assert.deepEqual(serviceTier.tiers, [
        {
          above: 272000,
          input: long[0] * 2,
          output: long[1] * 2,
          cacheRead: long[2] * 2,
          cacheWrite: long[3] * 2,
          writeBySeconds: { '1800': long[3] * 2, '43200': long[4] * 2 },
        },
      ]);
    }
  }
});

test('Claude Haiku 4.5 uses the specified cache-write bands and has no long-context or service-tier rules', () => {
  const rule = pricing.rules['anthropic/claude-haiku-4-5'];
  assert.equal(rule.source, claudeSource);
  assert.deepEqual(
    {
      input: rule.input,
      output: rule.output,
      cacheRead: rule.cacheRead,
      cacheWrite: rule.cacheWrite,
      writeBySeconds: rule.writeBySeconds,
    },
    { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25, writeBySeconds: { '300': 1.25, '3600': 2 } },
  );
  assert.equal('tiers' in rule, false);
  assert.equal('serviceTiers' in rule, false);
});
