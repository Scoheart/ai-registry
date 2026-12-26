import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { CatalogFeed } from '../src/compile.ts';
import { freeAccessSchema, secretPattern } from '../src/compile.ts';
import { hasCredentialQuery, summarizeAccess, type ProviderAccess } from '../src/public-catalog.ts';
import { validCanonicalModelId } from '../src/model-inheritance.ts';
import { writeAtomicFile, writeSnapshot } from './snapshots.ts';

const providerId = /^[a-z0-9][a-z0-9._-]*$/;
const counters = ['has_free_models', 'free_model_count', 'all_models_free'] as const;
const providerFields = new Set(['id', 'name', 'npm', 'api', 'models_url', 'api_key_url', 'doc', 'icon',
  'connections', 'aliases', 'search_names', 'source', 'sources', 'free_until', ...counters, 'models']);
const modelFields = new Set(['id', 'name', 'free', 'free_until', 'free_conditions', 'limit', 'cost', 'type',
  'status', 'tool_call', 'reasoning', 'modalities', 'canonical_model_id']);
const sensitiveField = /^(?:env|environment|headers|authorization|credentials?|password|secret|token|access_token|refresh_token|api_key)$/i;
const reserved = new Set(['__proto__', 'constructor', 'prototype']);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

function validProviderId(id: string) {
  return id.length <= 250 && providerId.test(id) && !reserved.has(id);
}

// Preserve array order and sort object keys for reproducible, content-addressed shards.
function canonical(value: unknown, modelMap = false, providerRoot = false): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const url = /^https?:\/\//i.test(value) ? URL.parse(value) : null;
    if (secretPattern.test(value) || (url && (url.username || url.password || hasCredentialQuery(url, true)))) {
      throw new Error('Sensitive data in public model catalog.');
    }
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(entry => canonical(entry));
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error('Invalid public model catalog value.');
  }
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, entry]) => {
    if (reserved.has(key) || (!modelMap && sensitiveField.test(key)) || secretPattern.test(key)) {
      throw new Error('Sensitive field in public model catalog.');
    }
    return [key, canonical(entry, providerRoot && key === 'models')];
  }));
}

async function statIfPresent(path: string) {
  try { return await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

async function requireFileOrMissing(path: string) {
  const stat = await statIfPresent(path);
  if (stat && !stat.isFile()) throw new Error('Unsafe model shard output.');
}

async function writeChanged(path: string, content: string) {
  const stat = await statIfPresent(path);
  if (stat && await readFile(path, 'utf8') === content) return;
  await writeAtomicFile(path, content);
}

type BaseEntry = {
  id: string; name: string; doc?: string; aliases?: string[]; search_names?: string[];
  hash: string; bytes: number; model_count: number; types: string[]; pack: string;
};
export type ModelIndexEntry = BaseEntry & ProviderAccess;
export type ModelIndex = { version: 3; providers: Record<string, ModelIndexEntry> };
const packs = '0123456789abcdef'.split('');
const packFor = (id: string) => sha256(id)[0];
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(x => typeof x === 'string' && !!x);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function baseEntry(id: string, provider: CatalogFeed[string], bytes: Buffer): BaseEntry {
  return { id, name: provider.name, ...(typeof provider.doc === 'string' ? { doc: provider.doc } : {}),
    ...(provider.aliases?.length ? { aliases: provider.aliases } : {}),
    ...(provider.search_names?.length ? { search_names: provider.search_names } : {}),
    hash: sha256(bytes), bytes: bytes.length, model_count: Object.keys(provider.models).length,
    types: [...new Set(Object.values(provider.models).flatMap(model => typeof model.type === 'string' ? [model.type] : []))].sort(compare),
    pack: packFor(id) };
}

function validAccess(provider: CatalogFeed[string]) {
  return freeAccessSchema.safeParse(provider).success &&
    Object.values(provider.models).every(model => freeAccessSchema.safeParse(model).success);
}

function matchesEntry(id: string, provider: CatalogFeed[string], bytes: Buffer, entry: BaseEntry, version: 2 | 3) {
  if (!validAccess(provider)) return false;
  const base = baseEntry(id, provider, bytes);
  // Only a previously published v2 snapshot can omit the counters during migration.
  if (version === 2) return counters.every(key => !Object.hasOwn(provider, key)) && same(base, entry);
  const summary = summarizeAccess(provider);
  return counters.every(key => provider[key] === summary[key]) &&
    !Object.hasOwn(provider, 'free') && provider.free_until === summary.free_until &&
    same({ ...base, ...summary }, entry);
}

function checkAliases(index: { providers: Record<string, BaseEntry> }) {
  const aliases = new Map<string, string>();
  for (const [id, entry] of Object.entries(index.providers)) for (const alias of entry.aliases ?? []) {
    if ((Object.hasOwn(index.providers, alias) && alias !== id) || (aliases.has(alias) && aliases.get(alias) !== id)) {
      throw new Error('Conflicting provider alias.');
    }
    aliases.set(alias, id);
  }
}
function parseJson(bytes: Buffer, error: string) {
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw new Error(error); }
}
async function regularFile(path: string) {
  await requireFileOrMissing(path);
  if (!(await statIfPresent(path))) throw new Error('Missing model snapshot file.');
  return readFile(path);
}
async function safeDirectory(path: string) {
  const stat = await statIfPresent(path);
  if (!stat || !stat.isDirectory()) throw new Error('Unsafe model snapshot directory.');
}

// The index and every referenced shard and pack must verify before a snapshot
// can be used for comparison or for retiring previously managed files.
export async function readModelSnapshot(directory: string): Promise<CatalogFeed | undefined> {
  const indexFile = join(directory, 'index.json');
  const indexStat = await statIfPresent(indexFile);
  if (!indexStat) {
    if (await statIfPresent(indexFile + '.sha256')) throw new Error('Invalid previous model index.');
    return undefined;
  }
  await safeDirectory(directory);
  const bytes = await regularFile(indexFile);
  if ((await regularFile(indexFile + '.sha256')).toString('utf8') !== sha256(bytes) + '\n') {
    throw new Error('Invalid previous model index checksum.');
  }
  const index = parseJson(bytes, 'Invalid previous model index.') as ModelIndex | { version: 2; providers: Record<string, BaseEntry> };
  if (!index || (index.version !== 2 && index.version !== 3) || !index.providers || typeof index.providers !== 'object' ||
      Array.isArray(index.providers)) throw new Error('Invalid previous model index version.');
  await safeDirectory(join(directory, 'providers'));
  await safeDirectory(join(directory, 'packs'));
  const result: CatalogFeed = Object.create(null);
  const grouped = new Map(packs.map(pack => [pack, [] as Buffer[]]));
  for (const id of Object.keys(index.providers).sort(compare)) {
    const entry = index.providers[id];
    if (!validProviderId(id) || !entry || entry.id !== id || typeof entry.name !== 'string' || !entry.name ||
        (entry.doc !== undefined && typeof entry.doc !== 'string') ||
        (entry.aliases !== undefined && !strings(entry.aliases)) ||
        (entry.search_names !== undefined && !strings(entry.search_names)) ||
        !/^[0-9a-f]{64}$/.test(entry.hash) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 ||
        !Number.isSafeInteger(entry.model_count) || entry.model_count < 0 ||
        !strings(entry.types) || entry.pack !== packFor(id)) throw new Error('Invalid previous model index entry.');
    const shard = await regularFile(join(directory, 'providers', id + '.json'));
    if (shard.length !== entry.bytes || sha256(shard) !== entry.hash || shard.at(-1) !== 10 ||
        shard.subarray(0, -1).includes(10)) throw new Error('Invalid previous model shard.');
    const provider = parseJson(shard, 'Invalid previous model shard.');
    if (!provider || typeof provider.name !== 'string' || !provider.models || typeof provider.models !== 'object' ||
        Array.isArray(provider.models) || !matchesEntry(id, provider, shard, entry, index.version)) {
      throw new Error('Invalid previous model shard metadata.');
    }
    result[id] = provider;
    grouped.get(entry.pack)!.push(shard);
  }
  checkAliases(index);
  for (const pack of packs) {
    const actual = await regularFile(join(directory, 'packs', pack + '.jsonl'));
    if (!actual.equals(Buffer.concat(grouped.get(pack)!))) throw new Error('Invalid previous model pack.');
  }
  return result;
}

export async function writeModelShards(directory: string, catalog: CatalogFeed): Promise<void> {
  const index: ModelIndex = { version: 3, providers: Object.create(null) };
  const shards = new Map<string, Buffer>();
  const grouped = new Map(packs.map(pack => [pack, [] as Buffer[]]));
  for (const id of Object.keys(catalog).sort(compare)) {
    if (!validProviderId(id)) throw new Error('Invalid public provider ID.');
    const provider = catalog[id];
    if (!provider || typeof provider.name !== 'string' || !provider.name || !provider.models ||
        typeof provider.models !== 'object' || Array.isArray(provider.models) ||
        Object.keys(provider).some(key => !providerFields.has(key))) throw new Error('Invalid public provider.');
    for (const model of Object.values(provider.models)) {
      if (!model || typeof model.name !== 'string' || Object.keys(model).some(key => !modelFields.has(key))) {
        throw new Error('Invalid public model.');
      }
      if (Object.hasOwn(model, 'canonical_model_id') && !validCanonicalModelId(model.canonical_model_id)) {
        throw new Error('Invalid canonical model ID.');
      }
    }
    if (!validAccess(provider)) throw new Error('Invalid public free access.');
    const summary = summarizeAccess(provider);
    if (Object.hasOwn(provider, 'free_until') && provider.free_until !== summary.free_until ||
        counters.some(key => Object.hasOwn(provider, key) && provider[key] !== summary[key])) {
      throw new Error('Invalid public free model summary.');
    }
    const published = { ...provider, ...summary };
    const bytes = Buffer.from(JSON.stringify(canonical(published, false, true)) + '\n');
    shards.set(id, bytes);
    index.providers[id] = { ...baseEntry(id, provider, bytes), ...summary };
    grouped.get(packFor(id))!.push(bytes);
  }
  checkAliases(index);
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory()) throw new Error('Unsafe model output directory.');
  const root = await realpath(directory);
  const previous = await readModelSnapshot(root);
  const providerDir = join(root, 'providers'), packDir = join(root, 'packs');
  for (const dir of [providerDir, packDir]) {
    const stat = await statIfPresent(dir);
    if (stat && !stat.isDirectory()) throw new Error('Unsafe model output directory.');
    await mkdir(dir, { recursive: true });
  }
  // Refuse collisions with files outside the last verified index, including on
  // an initial build. Unrelated files are never removed.
  for (const id of shards.keys()) {
    const path = join(providerDir, id + '.json');
    await requireFileOrMissing(path);
    if (!previous || !Object.hasOwn(previous, id)) {
      if (await statIfPresent(path)) throw new Error('Conflicting model shard output.');
    }
  }
  for (const pack of packs) {
    const path = join(packDir, pack + '.jsonl');
    await requireFileOrMissing(path);
    if (!previous && await statIfPresent(path)) throw new Error('Conflicting model pack output.');
  }
  for (const [id, bytes] of shards) await writeChanged(join(providerDir, id + '.json'), bytes.toString('utf8'));
  for (const pack of packs) await writeChanged(join(packDir, pack + '.jsonl'), Buffer.concat(grouped.get(pack)!).toString('utf8'));
  const indexJson = JSON.stringify(index) + '\n';
  const indexFile = join(root, 'index.json');
  if (!previous || (await readFile(indexFile, 'utf8')) !== indexJson) await writeSnapshot(indexFile, indexJson);
  for (const id of Object.keys(previous ?? {})) {
    if (!shards.has(id)) await unlink(join(providerDir, id + '.json'));
  }
}
