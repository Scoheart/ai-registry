import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod/v3';
import { parse, stringify } from 'smol-toml';
import { secretPattern, type CatalogOverlayMap } from './compile.ts';
import { lintModelOverlay } from './model-lint.ts';
import { isTable, modelOverrides, resolveModel, validCanonicalModelId, type BaseModels, type ModelLinks, type Table } from './model-inheritance.ts';
import { LabMetadataV2, OpencodePackageV2, type LabModelV2 } from './models-dev/schema-v2.ts';
import { ModelMetadata } from './models-dev/schema.ts';
import { labModelV2ToV1 } from './models-dev/translate.ts';
import { applicationFieldsOf, readDeployment, splitDeployment } from './deployment.ts';
import { publicLimit, publicPageUrl } from './public-catalog.ts';

// Encode uppercase, punctuation and empty segments reversibly on case-insensitive
// filesystems. Separators in an upstream ID become directories, never raw paths.
export function modelFile(id: string): string {
  if (!id || !id.isWellFormed() || id.trim() !== id || /[\x00-\x1f\x7f]/.test(id)) throw new Error('Invalid model ID.');
  const parts = id.split('/').map(part => {
    if (!part) return '%00';
    let name = [...Buffer.from(part)].map(byte => {
      const char = String.fromCharCode(byte);
      return /[a-z0-9._-]/.test(char) ? char : '%' + byte.toString(16).toUpperCase().padStart(2, '0');
    }).join('');
    name = name.replace(/^\./, '%2E').replace(/\.$/, '%2E').replace(/\.toml$/, '%2Etoml');
    if (/^(?:con|aux|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/.test(name)) name = '%' + name.charCodeAt(0).toString(16) + name.slice(1);
    if (name.length > 250) throw new Error('Model ID segment too long.');
    return name;
  });
  return parts.join('/') + '.toml';
}

function modelId(file: string): string {
  const id = file.slice(0, -5).split('/').map(part => part === '%00' ? '' : decodeURIComponent(part)).join('/');
  if (modelFile(id) !== file || ['__proto__', 'constructor', 'prototype'].includes(id)) {
    throw new Error(`Noncanonical model path: ${file}`);
  }
  return id;
}

type DocumentType = 'model' | 'provider' | 'extension';
const providerId = /^[a-z0-9][a-z0-9._-]*$/;
const providerFields = new Set(['name', 'npm', 'doc', 'api']);
const providerPatch = z.object({
  name: z.string().min(1), npm: z.string().min(1), doc: z.string().min(1), api: z.string(),
  env: z.array(z.string().regex(/^[A-Za-z0-9_]+$/)).min(1), opencodeai: OpencodePackageV2,
}).partial().strict();

function extensionRecords(fields: Table) {
  return [fields, ...(Array.isArray(fields.connections) ? fields.connections.filter(isTable) : [])];
}

export function parseSource(text: string, file: string, type: DocumentType = 'model'): Table {
  if (secretPattern.test(text)) throw new Error('Possible credential in ' + file);
  let source: Table;
  try {
    source = structuredClone(parse(text, { integersAsBigInt: 'asNeeded', unsafeKeyBehaviour: 'throw', maxDepth: 32 }));
  } catch (error) {
    const line = error instanceof Error && 'line' in error ? ' at line ' + error.line : '';
    throw new Error('Invalid TOML or duplicate key in ' + file + line);
  }
  if (type === 'provider') {
    if (!providerPatch.safeParse(source).success) throw new Error('Invalid Models.dev provider fields in ' + file);
    return source;
  }
  if (type === 'model') {
    if (source.schema !== 2) throw new Error('Expected schema = 2 in ' + file);
    if (Object.hasOwn(source, 'id') || Object.hasOwn(source, '_clear')) throw new Error('Invalid model field in ' + file);
    delete source.schema;
    return source;
  }
  if (source.version !== 1) throw new Error('Expected extension version = 1 in ' + file);
  delete source.version;
  for (const record of extensionRecords(source)) {
    if (!Object.hasOwn(record, '_clear')) continue;
    const fields = record._clear;
    if (!Array.isArray(fields) || !fields.length) throw new Error('Invalid _clear list in ' + file);
    for (const key of fields) {
      if (typeof key !== 'string' || !/^[a-z][a-z_]*$/.test(key) || key in record) {
        throw new Error('Invalid or conflicting _clear field in ' + file);
      }
      record[key] = null;
    }
    delete record._clear;
  }
  return source;
}

export function formatSource(source: Table, type: DocumentType = 'model'): string {
  const copy = structuredClone(source);
  if (type === 'extension') {
    for (const record of extensionRecords(copy)) {
      const fields = Object.keys(record).filter(key => record[key] === null);
      if (!fields.length) continue;
      for (const key of fields) delete record[key];
      record._clear = fields;
    }
  }
  const header = type === 'model' ? { schema: 2 } : type === 'extension' ? { version: 1 } : {};
  const text = stringify({ ...header, ...copy }).trimEnd() + '\n';
  if (!isDeepStrictEqual(parseSource(text, 'record', type), source)) throw new Error('Lossy TOML serialization.');
  return text;
}

function entries(directory: string) {
  if (!lstatSync(directory).isDirectory()) throw new Error('Expected a regular directory: ' + directory);
  return readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function readEntries(directory: string, kind: 'lab' | 'model' | 'extension', prefix = ''): Record<string, Table> {
  const result: Record<string, Table> = Object.create(null);
  for (const entry of entries(directory)) {
    const path = join(directory, entry.name);
    const file = prefix + entry.name;
    if (entry.isDirectory()) {
      Object.assign(result, readEntries(path, kind, file + '/'));
    } else {
      if (!entry.isFile() || !file.endsWith('.toml')) throw new Error('Unexpected model file: ' + file);
      // Upstream lab paths already have case-unique literal names.
      const id = kind === 'lab' ? file.slice(0, -5) : modelId(file);
      result[id] = parseSource(readFileSync(path, 'utf8'), file, kind === 'extension' ? 'extension' : 'model');
    }
  }
  return result;
}

export function readDefinitions(root: string) {
  const labs: Record<string, LabMetadataV2> = Object.create(null);
  const models: Record<string, ModelMetadata> = Object.create(null);
  const definitions: Record<string, LabModelV2> = Object.create(null);
  const bases: BaseModels = Object.create(null);
  const v2Only = new Set<string>();
  const labsDir = join(root, 'labs');
  for (const dir of existsSync(labsDir) ? entries(labsDir) : []) {
    const files = dir.isDirectory() ? entries(join(labsDir, dir.name)) : [];
    if (!providerId.test(dir.name) || files.length !== 1 || files[0].name !== 'lab.toml' || !files[0].isFile()) {
      throw new Error('Invalid lab directory: ' + dir.name);
    }
    const file = join(labsDir, dir.name, 'lab.toml');
    const parsed = LabMetadataV2.safeParse(parseSource(readFileSync(file, 'utf8'), file));
    if (!parsed.success) throw new Error('Invalid lab metadata: ' + dir.name);
    labs[dir.name] = parsed.data;
  }
  const directory = join(root, 'models');
  const seen = new Set<string>();
  for (const [id, source] of Object.entries(existsSync(directory) ? readEntries(directory, 'lab') : {})) {
    if (!validCanonicalModelId(id) || !providerId.test(id.split('/')[0]) || seen.has(id.toLowerCase())) {
      throw new Error('Invalid or colliding lab model ID: ' + id);
    }
    seen.add(id.toLowerCase());
    try {
      models[id] = ModelMetadata.parse(labModelV2ToV1({ ...source, id }));
    } catch {
      throw new Error('Invalid Models.dev lab model: ' + id);
    }
    // labModelV2ToV1 has validated the complete V2 definition. Do not
    // publish arbitrary metadata bags in the public lab lookup.
    const { metadata: _private, ...publicDefinition } = source;
    definitions[id] = { ...publicDefinition, id } as LabModelV2;
    const model = models[id];
    const urls = [
      ...(model.links ?? []).map(link => link.url),
      ...(model.weights ?? []).map(weight => weight.url),
      ...(model.benchmarks ?? []).flatMap(entry => entry.source === undefined ? [] : [entry.source]),
    ];
    if (urls.some(url => !publicPageUrl(url))) throw new Error('Unsafe model metadata link: ' + id);
    if (source.v2_only === true) v2Only.add(id);
    // Zero denotes an unavailable limit in some upstream records. Keep the
    // original metadata; don't advertise an unusable value as a gateway limit.
    const fields = applicationFieldsOf(model);
    const limit = publicLimit(model.limit);
    if (limit && Object.keys(limit).length) fields.limit = limit;
    else delete fields.limit;
    bases[id] = fields;
  }
  return { labs, definitions, models, bases, v2Only };
}

export type StandardPatch = {
  provider: Table;
  deployments: Record<string, Table>;
  v2Only: Set<string>;
};

export function readModelSources(directory: string) {
  const root = join(directory, '..');
  if (existsSync(join(root, 'overlay-providers.json')) || existsSync(join(root, 'base'))) {
    throw new Error('Remove the retired overlay or base directory.');
  }
  const definitions = readDefinitions(root);
  const links: ModelLinks = Object.create(null);
  const records: Table = Object.create(null);
  const standard: Record<string, StandardPatch> = Object.create(null);
  const providers = entries(directory);
  if (!providers.length) throw new Error('Expected at least one provider directory.');
  for (const entry of providers) {
    const id = entry.name;
    if (!entry.isDirectory() || !providerId.test(id) || ['constructor', 'prototype'].includes(id)) {
      throw new Error('Unexpected provider: ' + id);
    }
    const dir = join(directory, id);
    const contents = entries(dir);
    if (!contents.some(f => f.isFile() && f.name === 'provider.toml') ||
        contents.some(f => !(f.isFile() && ['provider.toml', 'gateway.toml'].includes(f.name)
          || f.isDirectory() && ['models', 'extensions'].includes(f.name)))) {
      throw new Error('Invalid source layout for ' + id);
    }
    const has = (name: string) => contents.some(f => f.name === name);
    const core = parseSource(readFileSync(join(dir, 'provider.toml'), 'utf8'), id + '/provider.toml', 'provider');
    const extension = has('gateway.toml')
      ? parseSource(readFileSync(join(dir, 'gateway.toml'), 'utf8'), id + '/gateway.toml', 'extension') : {};
    for (const [key, value] of Object.entries(extension)) {
      if (Object.hasOwn(core, key) || providerFields.has(key) && value !== null) {
        throw new Error('Conflicting provider field ' + key + ' in ' + id);
      }
    }
    const shared = Object.fromEntries(Object.entries(core).filter(([key]) => providerFields.has(key)));
    const provider: Table = { ...shared, ...extension };
    if (extension.models !== undefined && (!isTable(extension.models) || Object.keys(extension.models).length)) {
      throw new Error('Use separate model files for ' + id);
    }
    const patch: StandardPatch = { provider: core, deployments: Object.create(null), v2Only: new Set() };
    const identities: Record<string, string> = Object.create(null);
    const extensions = has('extensions') ? readEntries(join(dir, 'extensions'), 'extension') : {};
    const deployments = has('models') ? readEntries(join(dir, 'models'), 'model') : {};
    const models: Table = Object.create(null);
    for (const [key, source] of Object.entries(deployments)) {
      const label = id + '/' + key;
      const deployment = readDeployment(source, extensions[key] ?? {}, label, core.npm as string | undefined);
      models[key] = resolveModel(deployment.fields, definitions.bases, label);
      patch.deployments[key] = deployment.standard;
      if (source.v2_only === true) patch.v2Only.add(key);
      if (typeof source.base_model === 'string') identities[key] = source.base_model;
    }
    for (const key of Object.keys(extensions)) {
      if (!Object.hasOwn(deployments, key)) throw new Error('Orphan deployment extension in ' + id + '/' + key);
    }
    if (Object.keys(models).length) provider.models = models;
    links[id] = identities;
    records[id] = provider;
    standard[id] = patch;
  }
  return { overlay: lintModelOverlay(records), ...definitions, links, standard };
}

export function readModelOverlay(directory: string): CatalogOverlayMap {
  return readModelSources(directory).overlay;
}

export function providerSources(provider: CatalogOverlayMap[string], links: Record<string, string>, bases: BaseModels) {
  const { models, ...fields } = provider;
  const files = new Map<string, string>();
  const core: Table = {};
  const gateway: Table = {};
  for (const [key, value] of Object.entries(fields)) {
    if (providerFields.has(key) && value !== null) core[key] = value;
    else gateway[key] = value;
  }
  if (models && !Object.keys(models).length) gateway.models = {};
  files.set('provider.toml', Object.keys(core).length ? formatSource(core, 'provider') : '# Inherit provider metadata from Models.dev.\n');
  if (Object.keys(gateway).length) files.set('gateway.toml', formatSource(gateway, 'extension'));
  for (const [id, model] of Object.entries(models ?? {})) {
    const baseId = Object.hasOwn(links, id) ? links[id] : undefined;
    const deployment = splitDeployment(baseId ? modelOverrides(model, baseId, bases) : model);
    const file = modelFile(id);
    files.set('models/' + file, formatSource(deployment.core));
    if (Object.keys(deployment.extension).length) files.set('extensions/' + file, formatSource(deployment.extension, 'extension'));
  }
  return files;
}
