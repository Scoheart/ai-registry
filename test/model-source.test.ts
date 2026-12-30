import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { root } from '../scripts/paths.ts';
import { modelOverrides, resolveModel } from '../src/model-inheritance.ts';
import { formatSource, modelFile, parseSource, providerSources, readModelSources } from '../src/model-source.ts';
import { compilePublicCatalog } from '../src/public-catalog.ts';

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'registry-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const models = join(dir, 'data/models');
  const providers = join(models, 'providers');
  const base = join(models, 'base');
  mkdirSync(providers, { recursive: true });
  return { dir, models, providers, base };
}

function put(file: string, value: Record<string, unknown>) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, formatSource(value));
}

function writeProvider(providers: string, id: string, provider: Parameters<typeof providerSources>[0]) {
  for (const [path, source] of providerSources(provider, {}, {})) {
    const file = join(providers, id, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
}

test('source files preserve extensions, explicit clears and exact model IDs', (t) => {
  const { providers } = workspace(t);
  const provider = {
    name: 'Example',
    doc: null,
    connections: [{ protocol: 'openai-compatible' as const, base_url: null, auth_required: true }],
    models: {
      'Org/V2.3:free': {
        name: 'Model',
        free: false,
        free_until: '2026-12-31',
        limit: null,
        cost: { input: 0, output: 1.25 },
        reasoning: false,
      },
      'org/v2.3:free': { name: '模型', modalities: { input: ['text'], output: ['image'] } },
    },
  };
  writeProvider(providers, 'example', provider);
  assert.deepEqual(readModelSources(providers).overlay.example, provider);
  assert.deepEqual(parseSource(formatSource({ name: 'Example' }), 'example.toml'), { name: 'Example' });
  assert.throws(() => parseSource('schema = 2\ndoc = "x"\n_clear = ["doc"]', 'example.toml'));
});

test('loads a lab definition and a provider deployment with v2 fields', (t) => {
  const { models, providers } = workspace(t);
  put(join(models, 'labs/example/lab.toml'), { name: 'Example Lab' });
  put(join(models, 'models/example/model.toml'), {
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
  });
  const provider = join(providers, 'example');
  mkdirSync(join(provider, 'models'), { recursive: true });
  writeFileSync(join(provider, 'provider.toml'), 'name = "Example"\n');
  put(join(provider, 'models/model.toml'), {
    base_model: 'example/model',
    capabilities: { tools: { supported: true } },
    cost: { text: { input: { price: 0 }, output: { price: 1 } } },
  });
  writeFileSync(join(provider, 'gateway.toml'), 'version = 1\naliases = ["example-alias"]\n');
  const loaded = readModelSources(providers);
  assert.equal(loaded.overlay.example.name, 'Example');
  assert.deepEqual(loaded.overlay.example.aliases, ['example-alias']);
  assert.equal(loaded.links.example.model, 'example/model');
  assert.equal(loaded.overlay.example.models?.model.name, 'Model');
});

test('inheritance preserves arrays, false, null and omitted nested fields', () => {
  const bases = {
    'lab/model-v1': {
      name: 'Base',
      reasoning: true,
      tool_call: true,
      modalities: { input: ['text'], output: ['text'] },
      limit: { context: 32000, input: 30000, output: 2000 },
    },
  };
  const model = {
    name: 'Provider',
    reasoning: false,
    tool_call: true,
    modalities: { input: ['text'], output: ['image'] },
    limit: { context: 64000, output: 2000 },
  };
  const source = modelOverrides(model, 'lab/model-v1', bases);
  assert.deepEqual(source.base_model_omit, ['limit.input']);
  assert.deepEqual(resolveModel(source, bases, 'fixture'), model);
  assert.equal(resolveModel({ base_model: 'lab/model-v1', limit: null }, bases, 'fixture').limit, null);
  assert.throws(() => resolveModel({ base_model: 'lab/missing' }, bases, 'fixture'));
  for (const omit of [[], ['missing'], ['limit.missing'], ['__proto__.name'], [123]]) {
    assert.throws(() => resolveModel({ base_model: 'lab/model-v1', base_model_omit: omit }, bases, 'fixture'));
  }
});

test('provider files reject legacy schemas and retired base directories', (t) => {
  const { providers, models } = workspace(t);
  const file = join(providers, 'example/provider.toml');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'schema = 2\nname = "Example"\n');
  assert.throws(() => readModelSources(providers));
  writeFileSync(file, 'name = "Example"\n');
  mkdirSync(join(models, 'base'), { recursive: true });
  assert.throws(() => readModelSources(providers));
});

test('model paths are reversible and safe on case-insensitive filesystems', (t) => {
  const { providers } = workspace(t);
  const ids = ['Org/V2.3:free', 'org/v2.3:free', '../x', 'a//b', 'CON', 'con', 'x.toml/y', '模型'];
  const paths = ids.map(modelFile);
  assert.equal(new Set(paths.map((p) => p.toLowerCase())).size, ids.length);
  assert(paths.every((p) => !p.split('/').some((part) => part === '..' || part === '.')));
  assert.throws(() => modelFile(''));
  assert.throws(() => modelFile(' bad'));
  assert.throws(() => modelFile('a\u0000b'));
  writeProvider(providers, 'example', {
    name: 'Example',
    models: Object.fromEntries(ids.map((id) => [id, { name: 'Model' }])),
  });
  assert.deepEqual(Object.keys(readModelSources(providers).overlay.example.models ?? {}).sort(), [...ids].sort());
});

test('provider layout, aliases, symlinks and retired source are enforced', (t) => {
  const { providers, models } = workspace(t);
  assert.throws(() => readModelSources(providers), /at least one/i);
  writeProvider(providers, 'one.dev', { name: 'One', aliases: ['two'] });
  assert.equal(readModelSources(providers).overlay['one.dev'].name, 'One');
  writeProvider(providers, 'two', { name: 'Two' });
  assert.throws(() => readModelSources(providers), /alias/i);
  writeFileSync(join(models, 'overlay-providers.json'), '{}');
  assert.throws(() => readModelSources(providers), /retired/);
});

test('invalid values, sensitive input and symlinks cannot enter the catalog', (t) => {
  const { providers } = workspace(t);
  const file = join(providers, 'sample/provider.toml');
  mkdirSync(dirname(file), { recursive: true });
  for (const source of [
    'free_until = 2026-12-31',
    'api = nan',
    'api = 9007199254740993',
    'constructor = 123',
    'name = "broken" private-value',
    'name = "sk-' + 'x'.repeat(30) + '"',
  ]) {
    writeFileSync(file, 'name = "Sample"\n' + source);
    assert.throws(
      () => readModelSources(providers),
      (error: Error) => {
        assert.doesNotMatch(error.message, /private-value|xxxxxxxxxx/);
        return true;
      },
    );
  }
  writeFileSync(file, 'name = "Sample"');
  symlinkSync(file, join(providers, 'sample/alias.toml'));
  assert.throws(() => readModelSources(providers), /layout/i);
});

test('extensions require version one and a matching deployment', (t) => {
  const { providers } = workspace(t);
  const dir = join(providers, 'example');
  mkdirSync(join(dir, 'extensions'), { recursive: true });
  writeFileSync(join(dir, 'provider.toml'), 'name = "Example"\n');
  writeFileSync(join(dir, 'gateway.toml'), 'version = 2\nfree = true\n');
  assert.throws(() => readModelSources(providers), /version/i);
  writeFileSync(join(dir, 'gateway.toml'), 'version = 1\nfree = true\n');
  assert.throws(() => readModelSources(providers), /Unsupported catalog field.*free/);
  writeFileSync(join(dir, 'gateway.toml'), 'version = 1\n');
  writeFileSync(join(dir, 'extensions/orphan.toml'), 'version = 1\nfree = true\n');
  assert.throws(() => readModelSources(providers), /orphan/i);
});

test('null clears are confined to extensions', () => {
  const source = { doc: null, free: false };
  const text = formatSource(source, 'extension');
  assert.match(text, /version = 1/);
  assert.deepEqual(parseSource(text, 'gateway.toml', 'extension'), source);
  assert.throws(() => formatSource(source));
  assert.throws(() => parseSource('version = 1\ndoc = "x"\n_clear = ["doc"]', 'gateway.toml', 'extension'));
});

test('source parser rejects duplicate keys and unknown schema versions', () => {
  for (const source of ['schema = 2\nname = "A"\nname = "B"', 'schema = 1\nname = "A"']) {
    assert.throws(() => parseSource(source, 'example.toml'), /duplicate key|schema/i);
  }
});

test('JSON submissions commit only the affected source files and replays are unchanged', (t) => {
  const { dir, providers } = workspace(t);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env }).trim();
  for (const name of ['src', 'scripts', 'package.json']) cpSync(join(root, name), join(dir, name), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  for (const topic of ['agents', 'mcps', 'models']) {
    mkdirSync(join(dir, 'data', topic), { recursive: true });
    symlinkSync(join(root, 'data', topic, 'offers'), join(dir, 'data', topic, 'offers'), 'dir');
  }
  writeProvider(providers, 'one', { name: 'One', aliases: ['old'] });
  const sibling = '# Preserve comments in other providers\nname = "Two"\n';
  mkdirSync(join(providers, 'two'), { recursive: true });
  writeFileSync(join(providers, 'two/provider.toml'), sibling, { flag: 'w' });
  git('init', '-q');
  git('config', 'user.name', 'Registry test');
  git('config', 'user.email', 'registry@example.test');
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const submit = (provider_id: string) =>
    JSON.parse(
      execFileSync(process.execPath, ['scripts/submit-model-provider.ts'], {
        cwd: dir,
        encoding: 'utf8',
        env,
        input: JSON.stringify({
          provider_id,
          sources: ['https://example.com/models'],
          patch: { name: 'One', models: { 'org/m-1.2': { name: 'M' } } },
        }),
      }),
    );
  assert.equal(submit('old').status, 'committed');
  assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), 'data/models/providers/one/models/org/m-1.2.toml');
  assert.equal(readModelSources(providers).overlay.one.models?.['org/m-1.2'].name, 'M');
  assert.equal(readFileSync(join(providers, 'two/provider.toml'), 'utf8'), sibling);
  assert.equal(submit('old').status, 'unchanged');
  assert.equal(submit('new').status, 'committed');
  assert.deepEqual(git('diff', '--name-only', 'HEAD^', 'HEAD').split('\n'), [
    'data/models/providers/new/models/org/m-1.2.toml',
    'data/models/providers/new/provider.toml',
  ]);
  assert.equal(git('status', '--porcelain'), '');
});

test('CLI price edits preserve authored V2 metadata and migrate complete extension prices', (t) => {
  const { dir, providers } = workspace(t);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env }).trim();
  for (const name of ['src', 'scripts', 'package.json']) cpSync(join(root, name), join(dir, name), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  for (const topic of ['agents', 'mcps', 'models']) {
    mkdirSync(join(dir, 'data', topic), { recursive: true });
    symlinkSync(join(root, 'data', topic, 'offers'), join(dir, 'data', topic, 'offers'), 'dir');
  }
  const provider = join(providers, 'sample');
  mkdirSync(join(provider, 'models'), { recursive: true });
  mkdirSync(join(provider, 'extensions'), { recursive: true });
  const providerText = 'name = "Sample"\nenv = ["SAMPLE_API_KEY"]\nopencodeai = "@opencode/ai/providers/sample/chat"\n';
  const gatewayText = 'version = 1\naliases = ["sample-alias"]\n';
  writeFileSync(join(provider, 'provider.toml'), providerText);
  writeFileSync(join(provider, 'gateway.toml'), gatewayText);
  const rich = {
    name: 'Rich',
    description: 'Synthetic description',
    modalities: { input: ['text', 'image/png'], output: ['text'] },
    capabilities: { tools: { supported: true, strict: true, choice: ['auto', 'required'], search: true } },
    cost: { text: { input: { price: 2 }, output: { price: 1 } } },
  };
  put(join(provider, 'models/rich.toml'), rich);
  put(join(provider, 'models/plain.toml'), { name: 'Plain' });
  writeFileSync(join(provider, 'extensions/rich.toml'), formatSource({ free: true }, 'extension'));
  writeFileSync(join(provider, 'extensions/plain.toml'), formatSource({ cost: { input: 3 } }, 'extension'));
  git('init', '-q');
  git('config', 'user.name', 'Registry test');
  git('config', 'user.email', 'registry@example.test');
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const submit = () =>
    JSON.parse(
      execFileSync(process.execPath, ['scripts/submit-model-provider.ts'], {
        cwd: dir,
        encoding: 'utf8',
        env,
        input: JSON.stringify({
          provider_id: 'sample',
          sources: ['https://example.com/models'],
          patch: { models: { rich: { cost: { output: 5 } }, plain: { cost: { output: 6 } } } },
        }),
      }),
    );
  assert.equal(submit().status, 'committed');
  const authored = parseSource(readFileSync(join(provider, 'models/rich.toml'), 'utf8'), 'rich.toml');
  assert.equal(authored.description, rich.description);
  assert.deepEqual(authored.modalities, rich.modalities);
  assert.deepEqual(authored.capabilities, rich.capabilities);
  assert.deepEqual(authored.cost, { text: { input: { price: 2 }, output: { price: 5 } } });
  assert.equal(readFileSync(join(provider, 'provider.toml'), 'utf8'), providerText);
  assert.equal(readFileSync(join(provider, 'gateway.toml'), 'utf8'), gatewayText);
  assert.deepEqual(parseSource(readFileSync(join(provider, 'extensions/rich.toml'), 'utf8'), 'rich', 'extension'), {
    free: true,
  });
  assert.throws(() => readFileSync(join(provider, 'extensions/plain.toml')), { code: 'ENOENT' });
  assert.deepEqual(parseSource(readFileSync(join(provider, 'models/plain.toml'), 'utf8'), 'plain.toml').cost, {
    text: { input: { price: 3 }, output: { price: 6 } },
  });
  const head = git('rev-parse', 'HEAD');
  assert.equal(submit().status, 'unchanged');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), '');
});

test('OpenRouter uses the standard free chat tier for INTELLECT-4 and publishes its shared rate limits', () => {
  const { overlay } = readModelSources(join(root, 'data/models/providers'));
  const model = overlay.openrouter.models?.['prime-intellect/intellect-4:free'];
  assert.equal(model?.type, 'chat');
  assert.equal(model.free, true);
  assert.equal(model.free_conditions, undefined);
  assert.equal(model._existing_only, true);
  const offer = JSON.parse(
    readFileSync(join(root, 'data/models/offers/openrouter-intellect-4-free-20261230.json'), 'utf8'),
  );
  assert.equal(offer.model, 'prime-intellect/intellect-4:free');
  assert.match(offer.summary, /限流/);
  assert.equal(overlay.openrouter.models?.['prime-intellect/intellect-4']?.free, undefined);
  assert.deepEqual(model.cost, { input: 0, output: 0 });
  assert.deepEqual(model.modalities, { input: ['text'], output: ['text'] });
});

test('OpenRouter marks only the listed Particle-1 free deployment and inherits upstream prices', () => {
  const { overlay } = readModelSources(join(root, 'data/models/providers'));
  const id = 'particle-ai/particle-1';
  const free = id + ':free';
  const paid = { name: 'Particle-1', cost: { input: 1, output: 2 } };
  const compile = (listed: boolean) => {
    const models = {
      [id]: paid,
      ...(listed ? { [free]: { name: 'Particle-1 (free)', cost: { input: 0, output: 0 } } } : {}),
    };
    return compilePublicCatalog({ openrouter: { name: 'OpenRouter', models } }, { openrouter: overlay.openrouter })
      .openrouter.models;
  };
  const models = compile(true);
  assert.equal(models[free].free, true);
  assert.equal(models[free].type, 'chat');
  assert.deepEqual(models[free].cost, { input: 0, output: 0 });
  assert.equal(overlay.openrouter.models?.[free]?.cost, undefined);
  assert.equal(models[id].free, undefined);
  assert.deepEqual(models[id].cost, paid.cost);
  assert.equal(compile(false)[free], undefined);
});

test('FLOPMesh and Rapid Router publish only their reviewed free chat deployments at explicit zero rates', () => {
  const { overlay: providers } = readModelSources(join(root, 'data/models/providers'));
  for (const [id, base_url, count] of [
    ['flopmesh', 'https://api.flopmesh.com/v1', 5],
    ['rapid-router', 'https://rapidrouter.ai/api/v1', 2],
  ] as const) {
    const entry = providers[id];
    assert.ok(
      entry.connections?.some(
        (c) =>
          c.protocol === 'openai-compatible' &&
          c.base_url === base_url &&
          c.auth_required &&
          c.catalog_pricing !== false,
      ),
    );
    const free = Object.values(entry.models ?? {}).filter((m) => m.free === true);
    assert.equal(free.length, count);
    for (const m of free) {
      assert.deepEqual(m.cost, { input: 0, output: 0 });
      assert.ok(m.free_conditions);
      assert.deepEqual(m.modalities, { input: id === 'flopmesh' ? ['text'] : ['text', 'image'], output: ['text'] });
    }
  }
});
