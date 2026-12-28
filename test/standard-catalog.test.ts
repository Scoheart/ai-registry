import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { compileCatalogFeed } from '../src/compile.ts';
import { planModelEdits } from '../src/model-edits.ts';
import { formatSource, readDefinitions, readModelSources } from '../src/model-source.ts';
import { Provider } from '../src/models-dev/schema.ts';
import { standardCatalog, verifyUpstream } from '../src/standard-catalog.ts';

const model = {
  id: 'demo',
  name: 'Model',
  description: 'Example model',
  open_weights: false,
  release_date: '2026-01-01',
  last_updated: '2026-01-01',
  reasoning: false,
  tool_call: false,
  attachment: false,
  modalities: { input: ['text' as const], output: ['text' as const] },
  limit: { context: 8000, output: 2000 },
  cost: { input: 1, output: 0 },
};
const upstream = {
  demo: {
    id: 'demo',
    name: 'Demo',
    env: ['DEMO_API_KEY'],
    npm: '@ai-sdk/openai-compatible',
    api: 'https://demo.example.com/api',
    doc: 'https://demo.example.com/docs',
    models: { demo: model },
  },
};
const empty = {
  models: {},
  definitions: {},
  bases: {},
  v2Only: new Set<string>(),
  links: {},
  labs: {},
  standard: {},
  overlay: {},
};

test('the baseline must match the upstream contract and preserve exact identities', () => {
  verifyUpstream(upstream);
  for (const patch of [
    { id: 'other' },
    { env: ['DEMO=secret'] },
    { models: { other: model } },
    { free: true },
    { models: { demo: { ...model, open_weights: undefined } } },
  ]) {
    assert.throws(() => verifyUpstream({ demo: { ...upstream.demo, ...patch } }));
  }
  assert.throws(() => verifyUpstream('<!DOCTYPE html>'));
});

test('standard output excludes application fields, credentials and inherited routes on a host change', () => {
  const primary = structuredClone(upstream);
  primary.demo.doc += '#token=synthetic';
  Object.assign(primary.demo.models.demo, {
    provider: { api: 'https://other.example.com', headers: { Authorization: 'synthetic' } },
    experimental: { modes: { fast: { provider: { body: { data: 'synthetic' } } } } },
  });
  verifyUpstream(primary);
  const before = standardCatalog(primary, compileCatalogFeed(primary), empty);
  assert.equal(before.catalog.providers.demo.models.demo.provider?.api, 'https://other.example.com');
  assert(!JSON.stringify(before).includes('synthetic'));
  const updated = compileCatalogFeed(primary, { demo: { api: 'https://new.example.com/v1', free: true } });
  const { catalog } = standardCatalog(primary, updated, empty);
  const entry = catalog.providers.demo;
  assert(Provider.safeParse(entry).success);
  assert.equal(entry.api, 'https://new.example.com/v1');
  assert.equal(entry.models.demo.cost, undefined);
  assert.equal(entry.models.demo.provider, undefined);
  assert(!('free' in entry));
});

test('a fully documented local addition can graduate to the standard API', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'model-complete-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'models/lab'), { recursive: true });
  mkdirSync(join(root, 'providers/local/models'), { recursive: true });
  writeFileSync(
    join(root, 'models/lab/demo.toml'),
    formatSource({
      name: 'Demo',
      description: 'Lab description',
      release_date: '2026-01-01',
      open_weights: false,
      limit: model.limit,
      modalities: model.modalities,
      capabilities: {
        reasoning: { supported: false },
        tools: { supported: false },
        temperature: true,
        top_k: false,
        top_p: true,
      },
    }),
  );
  writeFileSync(
    join(root, 'providers/local/provider.toml'),
    formatSource(
      {
        name: 'Local',
        doc: 'https://local.example.com',
        env: ['LOCAL_API_KEY'],
        api: 'https://local.example.com/v1',
        npm: '@ai-sdk/openai-compatible',
      },
      'provider',
    ),
  );
  mkdirSync(join(root, 'providers/local/extensions'));
  writeFileSync(join(root, 'providers/local/extensions/demo.toml'), formatSource({ free: true }, 'extension'));
  writeFileSync(
    join(root, 'providers/local/models/demo.toml'),
    formatSource({
      base_model: 'lab/demo',
      cost: { text: { input: { price: 0 }, output: { price: 1 } } },
    }),
  );
  const sources = readModelSources(join(root, 'providers'));
  const merged = compileCatalogFeed(upstream, sources.overlay);
  const { catalog, gaps } = standardCatalog(upstream, merged, sources);
  assert(Provider.safeParse(catalog.providers.local).success);
  assert.equal(catalog.providers.local.models.demo.canonical_model_id, 'lab/demo');
  assert.equal(catalog.providers.local.models.demo.cost?.input, 0);
  assert(!gaps.local);
});

test('untrusted lab links and benchmark URLs fail without printing values', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'model-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'models/lab'), { recursive: true });
  const definition = {
    name: 'Example',
    description: 'Synthetic model',
    release_date: '2026-01-01',
    open_weights: false,
    modalities: model.modalities,
    limit: model.limit,
    capabilities: {
      reasoning: { supported: false },
      tools: { supported: false },
      temperature: true,
      top_k: false,
      top_p: true,
    },
  };
  for (const field of [
    { weights: [{ url: 'https://a:synthetic@example.com/' }] },
    { links: [{ url: 'https://example.com/?token=synthetic' }] },
    { benchmarks: [{ name: 'Example', score: 1, source: 'http://localhost/synthetic' }] },
  ]) {
    writeFileSync(join(root, 'models/lab/demo.toml'), formatSource({ ...definition, ...field }));
    assert.throws(
      () => readDefinitions(root),
      (error: Error) => {
        assert.match(error.message, /unsafe model metadata/i);
        assert(!error.message.includes('synthetic'));
        return true;
      },
    );
  }
});

test('an automated write preserves source notes and refuses to detach inline annotations', () => {
  const file = 'provider.toml';
  const old = 'name = "Old"\n';
  const next = 'name = "New"\n';
  const update = (text: string) => planModelEdits(new Map([[file, old]]), new Map([[file, next]]), () => text);
  assert.equal(update('# Evidence\n' + old).get(file)?.replacement, '# Evidence\n' + next);
  assert.throws(() => update('name = "Old" # Evidence\n'), /annotated/);
});
