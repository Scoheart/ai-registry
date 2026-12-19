import { secretPattern, type CatalogFeed, type CatalogFeedModel } from './compile.ts';
import { Model, ModelShape, ModelType, Provider, type ModelMetadata } from './models-dev/schema.ts';
import { isTable, type Table } from './model-inheritance.ts';
import { publicPageUrl } from './public-catalog.ts';
import type { readModelSources } from './model-source.ts';

type Sources = ReturnType<typeof readModelSources>;
const reserved = new Set(['__proto__', 'prototype', 'constructor']);
const envName = /^[A-Za-z0-9_]{1,128}$/;
const strictKeys = new Set(Object.keys(ModelShape.shape));

// Never coerce a partial/HTML response into the upstream baseline. An upstream
// contract change requires a review of the pinned schema before publication.
export function verifyUpstream(value: unknown): asserts value is Record<string, Provider> {
  if (!isTable(value) || !Object.keys(value).length) throw new Error('Missing Models.dev provider map.');
  let count = 0;
  for (const [id, candidate] of Object.entries(value)) {
    const result = Provider.safeParse(candidate);
    if (!result.success || id !== result.data.id || !/^[a-z0-9][a-z0-9._-]*$/.test(id) ||
        reserved.has(id) || result.data.env.some(name => !envName.test(name))) {
      const field = result.success ? 'id/env' : result.error.issues[0]?.path.join('.');
      throw new Error('Invalid Models.dev provider record at ' + field + '. Check the pinned schema.');
    }
    for (const [key, model] of Object.entries(result.data.models)) {
      if (key !== model.id || reserved.has(key) || !key.trim()) throw new Error('Invalid upstream deployment ID.');
      count++;
    }
  }
  if (!count) throw new Error('Empty Models.dev input.');
}

function isPublicEndpoint(raw: unknown) {
  // Templates are public metadata, never concrete routes in the application.
  if (typeof raw !== 'string' || /[?#\\\s]/.test(raw)) return false;
  const rendered = raw
    .replace(/^\$\{[A-Z0-9_]+\}(?=\/|$)/, 'https://placeholder.example.org')
    .replace(/^https:\/\/\$\{[A-Z0-9_]+\}(?=\/|$)/, 'https://placeholder.example.org')
    .replace(/\$?\{[A-Za-z0-9_-]+\}/g, 'placeholder');
  return !/[{}]/.test(rendered) && !!publicPageUrl(rendered);
}

function fieldNames(issues: readonly { path: (string | number)[] }[]) {
  return [...new Set(issues.map(issue => issue.path.join('.') || 'schema'))].sort();
}

function modelRecord(model: CatalogFeedModel, deployment: Table | undefined, base?: ModelMetadata): Table {
  const fields: Table = {};
  // Only metadata from the referenced lab is inheritable. In particular,
  // benchmarks, weights, licenses and links describe the lab, not the host.
  const inherited = ['description', 'family', 'attachment', 'temperature', 'open_weights', 'knowledge',
    'release_date', 'last_updated', 'structured_output'];
  for (const key of inherited) {
    if (base && Object.hasOwn(base, key)) fields[key] = base[key as keyof ModelMetadata];
  }
  for (const [key, value] of Object.entries(model)) {
    if (strictKeys.has(key) && value !== null) fields[key] = value;
  }
  // The compiled catalog already applied routing, price invalidation, explicit
  // nulls and partial limit/cost merges. Do not overwrite them with raw patch data.
  for (const key of [...inherited, 'reasoning_options', 'interleaved', 'provider']) {
    if (deployment && Object.hasOwn(deployment, key)) fields[key] = deployment[key];
  }
  if (isTable(fields.provider)) {
    const { npm, api, shape } = fields.provider;
    fields.provider = { ...(npm ? { npm } : {}), ...(api !== undefined ? { api } : {}), ...(shape ? { shape } : {}) };
  }
  // Experimental mode headers and arbitrary request bodies are not public registry data.
  delete fields.experimental;
  return fields;
}

type Gap = { provider?: string[]; models: Record<string, string[]> };

// A strict Models.dev V1 view of the same resolved data used by the apps.
// An incomplete deployment remains available in the application view. The
// report explains every difference by field path, never by confidential value.
export function standardCatalog(primary: Record<string, Provider>, merged: CatalogFeed, sources: Sources) {
  const providers: Record<string, Provider> = Object.create(null);
  const models = Object.fromEntries(Object.entries(sources.models).filter(([id]) => !sources.v2Only.has(id)));
  const gaps: Record<string, Gap> = Object.create(null);
  for (const [id, provider] of Object.entries(merged)) {
    const patch = sources.standard[id];
    const prior = primary[id];
    const metadata = {
      id, name: provider.name,
      env: patch?.provider.env ?? prior?.env,
      npm: patch?.provider.npm ?? prior?.npm,
      api: provider.api ?? undefined,
      doc: provider.doc?.split('#')[0],
    };
    const gap: Gap = { models: Object.create(null) };
    // Some native SDKs forbid a base URL in V1. A gateway-only route
    // remains in the application view, never as an invalid SDK override.
    if (prior && prior.api === undefined && prior.npm === metadata.npm && metadata.api !== undefined &&
        !Provider.safeParse({ ...metadata, models: {} }).success) {
      metadata.api = undefined;
    }
    const header = Provider.safeParse({ ...metadata, models: {} });
    if (!header.success) gap.provider = fieldNames(header.error.issues);
    else if (metadata.api !== undefined && !isPublicEndpoint(metadata.api)) gap.provider = ['api'];
    else if (!publicPageUrl(header.data.doc)) gap.provider = ['doc'];
    const included: Record<string, Model> = Object.create(null);
    for (const [key, model] of Object.entries(provider.models)) {
      const canonical = sources.links[id]?.[key] ?? model.canonical_model_id;
      const labId = typeof canonical === 'string' ? canonical : undefined;
      const authored = patch?.deployments[key];
      if (patch?.v2Only.has(key)) {
        gap.models[key] = ['v2_only'];
        continue;
      }
      const candidate = modelRecord(model, authored, typeof authored?.base_model === 'string' && labId ? sources.models[labId] : undefined);
      // Preserve V1's optional type when the local label exists only in the
      // application extension. A custom label must not change the upstream enum.
      if (authored && !ModelType.safeParse(candidate.type).success && prior?.models[key]) {
        if (prior.models[key].type === undefined) delete candidate.type;
        else candidate.type = prior.models[key].type;
      }
      if (labId && Object.hasOwn(models, labId)) candidate.canonical_model_id = labId;
      else delete candidate.canonical_model_id;
      const parsed = Model.safeParse(candidate);
      if (!parsed.success) gap.models[key] = fieldNames(parsed.error.issues);
      else if (parsed.data.provider?.api !== undefined && !isPublicEndpoint(parsed.data.provider.api)) {
        gap.models[key] = ['provider.api'];
      } else included[key] = parsed.data;
    }
    if (gap.provider || Object.keys(gap.models).length) gaps[id] = gap;
    if (header.success && !gap.provider) providers[id] = { ...header.data, models: included };
  }
  if (!Object.values(providers).some(item => Object.keys(item.models).length)) {
    throw new Error('Refusing to publish an empty standard catalog.');
  }
  const catalog = { models, providers };
  if (secretPattern.test(JSON.stringify(catalog))) throw new Error('Possible credential in standard catalog.');
  return { catalog, gaps };
}
