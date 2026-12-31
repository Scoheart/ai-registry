import { mkdir, readFile, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { freeAccessSchema, secretPattern, type CatalogFeed } from './compile.ts';
import { validModelQuotas } from './free-quota.ts';
import { validCanonicalModelId } from './model-inheritance.ts';
import { summarizeAccess, type ProviderAccess } from './public-catalog.ts';
import { compareAscii, isReservedKey, isValidProviderId, sha256 } from './shared/constants.ts';
import {
  mapConcurrent,
  readRegularFile,
  requireFileOrMissing,
  requireRegularDirectory,
  statIfPresent,
  writeChangedFile,
} from './shared/fs.ts';
import { hasCredentialQuery } from './shared/url.ts';
import { writeSnapshot } from './snapshots.ts';

const counters = ['has_free_models', 'free_model_count', 'all_models_free'] as const;
const providerFields = new Set([
  'id',
  'name',
  'npm',
  'api',
  'models_url',
  'api_key_url',
  'doc',
  'icon',
  'connections',
  'aliases',
  'search_names',
  'source',
  'sources',
  'free_until',
  ...counters,
  'models',
]);
const modelFields = new Set([
  'id',
  'name',
  'free',
  'free_until',
  'free_conditions',
  'free_quota',
  'limit',
  'cost',
  'type',
  'status',
  'tool_call',
  'reasoning',
  'modalities',
  'canonical_model_id',
]);
const sensitiveField =
  /^(?:env|environment|headers|authorization|credentials?|password|secret|token|access_token|refresh_token|api_key)$/i;
const IO_CONCURRENCY = 64;

declare const verifiedTokenBrand: unique symbol;
export type VerifiedSnapshotToken = { readonly [verifiedTokenBrand]: true };
const verifiedSnapshots = new WeakMap<VerifiedSnapshotToken, { root: string; catalog: CatalogFeed | undefined }>();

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
  if (Array.isArray(value)) return value.map((entry) => canonical(entry));
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error('Invalid public model catalog value.');
  }
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => compareAscii(a, b))
      .map(([key, entry]) => {
        if (isReservedKey(key) || (!modelMap && sensitiveField.test(key)) || secretPattern.test(key)) {
          throw new Error('Sensitive field in public model catalog.');
        }
        return [key, canonical(entry, providerRoot && key === 'models')];
      }),
  );
}

type BaseEntry = {
  id: string;
  name: string;
  doc?: string;
  aliases?: string[];
  search_names?: string[];
  hash: string;
  bytes: number;
  model_count: number;
  types: string[];
  pack: string;
};
export type ModelIndexEntry = BaseEntry & ProviderAccess;
export type ModelIndex = { version: 4; providers: Record<string, ModelIndexEntry> };
const packs = '0123456789abcdef'.split('');
const packFor = (id: string) => sha256(id)[0];
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((x) => typeof x === 'string' && x.length > 0);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function baseEntry(id: string, provider: CatalogFeed[string], bytes: Buffer): BaseEntry {
  return {
    id,
    name: provider.name,
    ...(typeof provider.doc === 'string' ? { doc: provider.doc } : {}),
    ...(provider.aliases?.length ? { aliases: provider.aliases } : {}),
    ...(provider.search_names?.length ? { search_names: provider.search_names } : {}),
    hash: sha256(bytes),
    bytes: bytes.length,
    model_count: Object.keys(provider.models).length,
    types: [
      ...new Set(
        Object.values(provider.models).flatMap((model) => (typeof model.type === 'string' ? [model.type] : [])),
      ),
    ].sort(compareAscii),
    pack: packFor(id),
  };
}

function validAccess(provider: CatalogFeed[string]): boolean {
  return (
    freeAccessSchema.safeParse(provider).success &&
    Object.values(provider.models).every((model) => freeAccessSchema.safeParse(model).success)
  );
}

function matchesEntry(id: string, provider: CatalogFeed[string], bytes: Buffer, entry: BaseEntry): boolean {
  if (!validAccess(provider)) return false;
  const base = baseEntry(id, provider, bytes);
  if (!validModelQuotas(provider.models)) return false;
  const summary = summarizeAccess(provider);
  return (
    counters.every((key) => provider[key] === summary[key]) &&
    !Object.hasOwn(provider, 'free') &&
    provider.free_until === summary.free_until &&
    same({ ...base, ...summary }, entry)
  );
}

function checkAliases(index: { providers: Record<string, BaseEntry> }): void {
  const aliases = new Map<string, string>();
  for (const [id, entry] of Object.entries(index.providers)) {
    for (const alias of entry.aliases ?? []) {
      if (
        (Object.hasOwn(index.providers, alias) && alias !== id) ||
        (aliases.has(alias) && aliases.get(alias) !== id)
      ) {
        throw new Error('Conflicting provider alias.');
      }
      aliases.set(alias, id);
    }
  }
}

function parseJson(bytes: Buffer, error: string): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(error);
  }
}

const regularFile = (path: string) =>
  readRegularFile(path, 'Missing model snapshot file.', 'Unsafe model shard output.');
const safeDirectory = (path: string) => requireRegularDirectory(path, 'Unsafe model snapshot directory.');

// The index and every referenced shard and pack must verify before a snapshot
// can be used for comparison or for retiring previously managed files.
export async function readModelSnapshot(directory: string): Promise<CatalogFeed | undefined> {
  const indexFile = join(directory, 'index.json');
  const indexStat = await requireFileOrMissing(indexFile, 'Unsafe model shard output.');
  if (!indexStat) {
    if (await statIfPresent(indexFile + '.sha256')) throw new Error('Invalid previous model index.');
    return undefined;
  }
  await safeDirectory(directory);
  const [bytes, checksumBytes] = await Promise.all([regularFile(indexFile), regularFile(indexFile + '.sha256')]);
  if (checksumBytes.toString('utf8') !== sha256(bytes) + '\n') {
    throw new Error('Invalid previous model index checksum.');
  }
  const index = parseJson(bytes, 'Invalid previous model index.') as ModelIndex;
  if (
    !index ||
    index.version !== 4 ||
    !index.providers ||
    typeof index.providers !== 'object' ||
    Array.isArray(index.providers)
  ) {
    throw new Error('Invalid previous model index version.');
  }
  await Promise.all([safeDirectory(join(directory, 'providers')), safeDirectory(join(directory, 'packs'))]);

  const sortedIds = Object.keys(index.providers).sort(compareAscii);
  for (const id of sortedIds) {
    const entry = index.providers[id];
    if (
      !isValidProviderId(id) ||
      !entry ||
      entry.id !== id ||
      typeof entry.name !== 'string' ||
      !entry.name ||
      (entry.doc !== undefined && typeof entry.doc !== 'string') ||
      (entry.aliases !== undefined && !strings(entry.aliases)) ||
      (entry.search_names !== undefined && !strings(entry.search_names)) ||
      !/^[0-9a-f]{64}$/.test(entry.hash) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 1 ||
      !Number.isSafeInteger(entry.model_count) ||
      entry.model_count < 0 ||
      !strings(entry.types) ||
      entry.pack !== packFor(id)
    ) {
      throw new Error('Invalid previous model index entry.');
    }
  }

  const verifiedShards = await mapConcurrent(sortedIds, IO_CONCURRENCY, async (id) => {
    const entry = index.providers[id];
    const shard = await regularFile(join(directory, 'providers', id + '.json'));
    if (
      shard.length !== entry.bytes ||
      sha256(shard) !== entry.hash ||
      shard.at(-1) !== 10 ||
      shard.subarray(0, -1).includes(10)
    ) {
      throw new Error('Invalid previous model shard.');
    }
    const provider = parseJson(shard, 'Invalid previous model shard.') as CatalogFeed[string] | null;
    if (
      !provider ||
      typeof provider.name !== 'string' ||
      !provider.models ||
      typeof provider.models !== 'object' ||
      Array.isArray(provider.models) ||
      !matchesEntry(id, provider, shard, entry)
    ) {
      throw new Error('Invalid previous model shard metadata.');
    }
    return { id, pack: entry.pack, shard, provider };
  });

  const result: CatalogFeed = Object.create(null);
  const grouped = new Map(packs.map((pack) => [pack, [] as Buffer[]]));
  for (const { id, pack, shard, provider } of verifiedShards) {
    result[id] = provider;
    grouped.get(pack)!.push(shard);
  }
  checkAliases(index);
  await Promise.all(
    packs.map(async (pack) => {
      const actual = await regularFile(join(directory, 'packs', pack + '.jsonl'));
      if (!actual.equals(Buffer.concat(grouped.get(pack)!))) throw new Error('Invalid previous model pack.');
    }),
  );
  return result;
}

export async function readVerifiedModelSnapshot(
  directory: string,
): Promise<{ catalog: CatalogFeed | undefined; verified?: VerifiedSnapshotToken }> {
  const catalog = await readModelSnapshot(directory);
  if (!catalog) return { catalog };
  const root = await realpath(directory);
  const verified = {} as VerifiedSnapshotToken;
  verifiedSnapshots.set(verified, { root, catalog });
  return { catalog, verified };
}

export async function writeModelShards(
  directory: string,
  catalog: CatalogFeed,
  options?: { verified?: VerifiedSnapshotToken },
): Promise<void> {
  const index: ModelIndex = { version: 4, providers: Object.create(null) };
  const shards = new Map<string, Buffer>();
  const grouped = new Map(packs.map((pack) => [pack, [] as Buffer[]]));
  for (const id of Object.keys(catalog).sort(compareAscii)) {
    if (!isValidProviderId(id)) throw new Error('Invalid public provider ID.');
    const provider = catalog[id];
    if (
      !provider ||
      typeof provider.name !== 'string' ||
      !provider.name ||
      !provider.models ||
      typeof provider.models !== 'object' ||
      Array.isArray(provider.models) ||
      Object.keys(provider).some((key) => !providerFields.has(key))
    ) {
      throw new Error('Invalid public provider.');
    }
    for (const model of Object.values(provider.models)) {
      if (!model || typeof model.name !== 'string' || Object.keys(model).some((key) => !modelFields.has(key))) {
        throw new Error('Invalid public model.');
      }
      if (Object.hasOwn(model, 'canonical_model_id') && !validCanonicalModelId(model.canonical_model_id)) {
        throw new Error('Invalid canonical model ID.');
      }
    }
    if (!validAccess(provider)) throw new Error('Invalid public free access.');
    const summary = summarizeAccess(provider);
    if (
      (Object.hasOwn(provider, 'free_until') && provider.free_until !== summary.free_until) ||
      counters.some((key) => Object.hasOwn(provider, key) && provider[key] !== summary[key])
    ) {
      throw new Error('Invalid public free model summary.');
    }
    const models = Object.fromEntries(
      Object.entries(provider.models).map(([key, model]) => [
        key,
        model.free === true && model.free_quota === undefined
          ? { ...model, free_quota: { status: 'unknown', reason: model.free_conditions ? 'unresolved' : 'no_terms' } }
          : model,
      ]),
    );
    if (!validModelQuotas(models)) throw new Error('Invalid public free quota for ' + id);
    const published = { ...provider, ...summary, models };
    const bytes = Buffer.from(JSON.stringify(canonical(published, false, true)) + '\n');
    shards.set(id, bytes);
    index.providers[id] = { ...baseEntry(id, provider, bytes), ...summary };
    grouped.get(packFor(id))!.push(bytes);
  }
  checkAliases(index);
  await mkdir(directory, { recursive: true });
  await requireRegularDirectory(directory, 'Unsafe model output directory.');
  const root = await realpath(directory);
  const cached = options?.verified ? verifiedSnapshots.get(options.verified) : undefined;
  const previous = cached && cached.root === root ? cached.catalog : await readModelSnapshot(root);
  const providerDir = join(root, 'providers');
  const packDir = join(root, 'packs');
  for (const dir of [providerDir, packDir]) {
    const stat = await statIfPresent(dir);
    if (stat && !stat.isDirectory()) throw new Error('Unsafe model output directory.');
    await mkdir(dir, { recursive: true });
  }
  // Refuse collisions with files outside the last verified index, including on
  // an initial build. Unrelated files are never removed.
  const shardEntries = [...shards.entries()];
  await Promise.all([
    mapConcurrent(shardEntries, IO_CONCURRENCY, async ([id]) => {
      const path = join(providerDir, id + '.json');
      const existing = await requireFileOrMissing(path, 'Unsafe model shard output.');
      if (existing && (!previous || !Object.hasOwn(previous, id))) {
        throw new Error('Conflicting model shard output.');
      }
    }),
    Promise.all(
      packs.map(async (pack) => {
        const path = join(packDir, pack + '.jsonl');
        const existing = await requireFileOrMissing(path, 'Unsafe model shard output.');
        if (existing && !previous) throw new Error('Conflicting model pack output.');
      }),
    ),
  ]);

  await Promise.all([
    mapConcurrent(shardEntries, IO_CONCURRENCY, ([id, bytes]) =>
      writeChangedFile(join(providerDir, id + '.json'), bytes),
    ),
    Promise.all(
      packs.map((pack) => writeChangedFile(join(packDir, pack + '.jsonl'), Buffer.concat(grouped.get(pack)!))),
    ),
  ]);
  const indexJson = JSON.stringify(index) + '\n';
  const indexFile = join(root, 'index.json');
  if (!previous || (await readFile(indexFile, 'utf8')) !== indexJson) await writeSnapshot(indexFile, indexJson);
  const staleIds = Object.keys(previous ?? {}).filter((id) => !shards.has(id));
  await mapConcurrent(staleIds, IO_CONCURRENCY, (id) => unlink(join(providerDir, id + '.json')));
}
