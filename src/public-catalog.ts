import { isTable, type BaseModels, type ModelLinks } from './model-inheritance.ts';
import { isIP } from 'node:net';
import { compileCatalogFeed, normalizeConnections, parseOverlayInput } from './compile.ts';
import type { CatalogFeed, CatalogFeedModel, CatalogFeedProvider } from './compile.ts';

const localHost = /(^|\.)(localhost|local|lan|internal|home|invalid|test|onion|ts\.net)\.?$/i;
const secretParameter = /^(?:api[-_]?key|key|token|(?:access|refresh)[-_]?token|client[-_]?secret|secret|password|authorization|signature|sig|x-amz-[\w-]+)$/i;

export function hasCredentialQuery(url: URL, page = false): boolean {
  const navigation = page && ['bailian.console.aliyun.com', 'bailian.console.alibabacloud.com'].includes(url.hostname);
  return [...url.searchParams].some(([key, value]) =>
    secretParameter.test(key) && !(navigation && key === 'apiKey' && value === '1'));
}

export function isDocumentationUrl(url: URL): boolean {
  return /(?:openapi|swagger|schema)\.(?:json|ya?ml)\/?$/i.test(url.pathname)
    || /\/(?:docs?|documentation)\/(?:.*\/)?models\/?$/i.test(url.pathname);
}

function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || /[\s\\<>{}]|%3[ce]|%7[bd]/iu.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  if (!url.hostname.includes('.') || isIP(url.hostname.replace(/^\[|\]$/g, '')) || localHost.test(url.hostname)) return null;
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function publicPageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\x00-\x1f\\]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || hasCredentialQuery(url, true)) return null;
  if (!url.hostname.includes('.') || isIP(url.hostname.replace(/^\[|\]$/g, '')) || localHost.test(url.hostname)) return null;
  return url.href;
}

function deriveModelsUrl(connections: CatalogFeedProvider['connections']) {
  const first = connections?.find(route => route.base_url);
  return first?.base_url && first.protocol !== 'bedrock-converse' ? first.base_url + '/models' : null;
}

function numericMap(value: Record<string, unknown> | null | undefined) {
  return value == null ? value : Object.fromEntries(Object.entries(value).filter(([, entry]) =>
    typeof entry === 'number' && Number.isFinite(entry) && entry >= 0));
}

export function publicLimit(limit: CatalogFeedModel['limit']) {
  if (limit == null) return limit;
  const { context, input, output } = limit;
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  const max = valid(context) ? context : Number.MAX_SAFE_INTEGER;
  return {
    ...(valid(context) ? { context } : {}),
    ...(valid(input) && input <= max ? { input } : {}),
    ...(valid(output) && output <= max ? { output } : {}),
  };
}

export function publicCost(cost: CatalogFeedModel['cost']) {
  if (cost == null) return cost;
  const result: Record<string, unknown> = numericMap(cost)!;
  // Keep only public, numeric rates. Never copy arbitrary nested upstream fields.
  const rates = (value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('Invalid context rates.');
    const fields = ['input', 'output', 'cache_read', 'cache_write', 'reasoning', 'input_audio', 'output_audio'];
    const entries = Object.entries(value).filter(([key]) => fields.includes(key));
    const clean = numericMap(Object.fromEntries(entries))!;
    if (Object.keys(clean).length !== entries.length) throw new Error('Invalid context rates.');
    if (clean.input === undefined || clean.output === undefined) throw new Error('Missing context rates.');
    return clean;
  };
  if (cost.context_over_200k !== undefined) result.context_over_200k = rates(cost.context_over_200k);
  if (cost.tiers !== undefined) {
    if (!Array.isArray(cost.tiers)) throw new Error('Invalid price tiers.');
    const seen = new Set<number>();
    result.tiers = cost.tiers.map(entry => {
      const size = entry?.tier?.size;
      if (entry?.tier?.type !== 'context' || !Number.isSafeInteger(size) || size <= 0 || seen.has(size)) {
        throw new Error('Invalid or duplicate context tier.');
      }
      seen.add(size);
      return { ...rates(entry), tier: { type: 'context', size } };
    }).sort((a, b) => a.tier.size - b.tier.size);
  }
  return result;
}

function publicModel(id: string, model: CatalogFeedModel): CatalogFeedModel {
  const modalities = model.modalities;
  return {
    id,
    name: model.name,
    ...(model.free !== undefined ? { free: model.free } : {}),
    ...(model.free_until !== undefined ? { free_until: model.free_until } : {}),
    ...(model.free_conditions !== undefined ? { free_conditions: model.free_conditions } : {}),
    ...(model.limit !== undefined ? { limit: publicLimit(model.limit) } : {}),
    ...(model.cost !== undefined ? { cost: publicCost(model.cost) } : {}),
    ...(typeof model.type === 'string' ? { type: model.type } : {}),
    ...(typeof model.status === 'string' ? { status: model.status } : {}),
    ...(typeof model.tool_call === 'boolean' ? { tool_call: model.tool_call } : {}),
    ...(typeof model.reasoning === 'boolean' ? { reasoning: model.reasoning } : {}),
    ...(modalities && typeof modalities === 'object' && 'input' in modalities && 'output' in modalities
      && Array.isArray(modalities.input) && Array.isArray(modalities.output)
      ? { modalities: { input: modalities.input.filter(value => typeof value === 'string'),
        output: modalities.output.filter(value => typeof value === 'string') } } : {}),
  };
}

export type ProviderAccess = {
  free_until?: string;
  has_free_models: boolean;
  free_model_count: number;
  all_models_free: boolean;
};

// Count catalog declarations independently of the reader's clock. A date-only
// deadline covers that entire UTC day. A timestamp is an exclusive cutoff.
const endTime = (value: string) => Date.parse(value) + (value.length === 10 ? 86_400_000 : 0);

export function summarizeAccess(provider: CatalogFeedProvider): ProviderAccess {
  const models = Object.values(provider.models);
  const labeled = models.filter(model => model.free === true);
  const hasFree = labeled.length > 0;
  const ends = labeled.map(model => model.free_until);
  const until = hasFree && ends.every((end): end is string => typeof end === 'string')
    ? ends.reduce((last, end) => endTime(end) > endTime(last) ? end : last)
    : undefined;
  return {
    ...(until !== undefined ? { free_until: until } : {}),
    has_free_models: hasFree,
    free_model_count: labeled.length,
    all_models_free: hasFree && labeled.length === models.length,
  };
}

type ApplicationProvider = CatalogFeedProvider & ProviderAccess;

function publicProvider(id: string, provider: CatalogFeedProvider): ApplicationProvider {
  const cleanedApi = provider.api !== undefined ? publicUrl(provider.api) : undefined;
  const cleanedConnections = normalizeConnections(id, provider).map((connection) => ({
    ...connection,
    base_url: publicUrl(connection.base_url),
  }));
  const cleanedModelsUrl = provider.models_url !== undefined
    ? publicUrl(provider.models_url)
    : deriveModelsUrl(cleanedConnections);
  const primary = cleanedConnections.find(route => route.base_url)?.base_url;
  if (primary && cleanedModelsUrl && new URL(primary).origin !== new URL(cleanedModelsUrl).origin) {
    throw new Error('Model list must use the primary connection origin for ' + id);
  }
  const cleanedDoc = publicPageUrl(provider.doc);
  const cleanedApiKeyUrl = publicPageUrl(provider.api_key_url) ?? cleanedDoc;
  return {
    id,
    name: provider.name,
    ...(provider.npm ? { npm: provider.npm } : {}),
    ...(cleanedApi !== undefined ? { api: cleanedApi } : {}),
    ...(cleanedModelsUrl && !isDocumentationUrl(new URL(cleanedModelsUrl)) ? { models_url: cleanedModelsUrl } : {}),
    ...(cleanedApiKeyUrl ? { api_key_url: cleanedApiKeyUrl } : {}),
    ...(cleanedDoc ? { doc: cleanedDoc } : {}),
    ...(provider.icon ? { icon: provider.icon } : {}),
    ...(cleanedConnections.length ? { connections: cleanedConnections } : {}),
    ...(provider.aliases?.length ? { aliases: provider.aliases } : {}),
    ...(provider.search_names?.length ? { search_names: provider.search_names } : {}),
    ...(provider.sources?.length ? { sources: provider.sources } : {}),
    ...(provider.source ? { source: provider.source } : {}),
    ...summarizeAccess(provider),
    models: Object.fromEntries(Object.entries(provider.models).map(([modelId, model]) => [modelId, publicModel(modelId, model)])),
  };
}

export function compilePublicCatalog(primary: unknown, overlay: unknown) {
  return projectApplication(compileCatalogFeed(primary, parseOverlayInput(overlay)));
}

export function projectApplication(compiled: CatalogFeed): Record<string, ApplicationProvider> {
  return Object.fromEntries(Object.entries(compiled).map(([id, provider]) => [id, publicProvider(id, provider)]));
}

export function linkedProviders(primary: unknown, feed: Record<string, ApplicationProvider>, bases: BaseModels, links: ModelLinks) {
  const providers: Record<string, ApplicationProvider> = Object.create(null);
  for (const [id, provider] of Object.entries(feed)) {
    const upstream = isTable(primary) ? primary[id] : undefined;
    const originals = isTable(upstream) && isTable(upstream.models) ? upstream.models : {};
    const entries = Object.entries(provider.models).map(([key, model]) => {
      const raw = originals[key];
      const canonical = links[id]?.[key] ?? (isTable(raw) ? raw.canonical_model_id : undefined);
      if (typeof canonical !== 'string' || !Object.hasOwn(bases, canonical)) return [key, model];
      return [key, { ...model, canonical_model_id: canonical }];
    });
    providers[id] = { ...provider, models: Object.fromEntries(entries) };
  }
  return providers;
}

// Compare identities, not just totals: unrelated additions can hide a missing provider.
export function checkSnapshot(previous: CatalogFeed, next: CatalogFeed, overlay: ReturnType<typeof parseOverlayInput>) {
  if (!Object.values(next).some(provider => Object.keys(provider.models).length > 0)) {
    throw new Error('Refusing to publish a model catalog with no models.');
  }
  const warnings: string[] = [];
  const aliases = new Map<string, string>();
  for (const [id, provider] of Object.entries(next)) {
    for (const alias of provider.aliases ?? []) {
      if ((Object.hasOwn(next, alias) && alias !== id) || (aliases.has(alias) && aliases.get(alias) !== id)) {
        throw new Error('Conflicting provider alias: ' + alias);
      }
      aliases.set(alias, id);
    }
  }
  let total = 0;
  let removed = 0;
  let prices = 0;
  let lostPrices = 0;
  let lostTiers = 0;
  const changedPrices: string[] = [];
  const critical = new Set(['openai', 'anthropic', 'google', 'openrouter']);
  for (const [id, before] of Object.entries(previous)) {
    if (overlay[id]?._disabled) continue;
    const after = next[aliases.get(id) ?? id];
    const keys = Object.keys(before.models).filter(key => !overlay[id]?.models?.[key]?._disabled);
    const missing = keys.filter(key => !after || !Object.hasOwn(after.models, key));
    removed += missing.length;
    total += keys.length;
    if (!after && (critical.has(id) || keys.length >= 10)) warnings.push(id + ' disappeared');
    else if (missing.length && (missing.length === keys.length || missing.length >= keys.length / 2 && keys.length >= 10)) {
      warnings.push(id + ' lost ' + missing.length + '/' + keys.length + ' models');
    }
    const primary = before.connections?.find(route => route.base_url);
    const replacement = after?.connections?.find(route => route.base_url);
    if (primary && after && !overlay[id]?.connections && !overlay[id]?.api &&
        (primary.base_url !== replacement?.base_url || primary.protocol !== replacement?.protocol)) {
      warnings.push(id + ' changed default route');
    }
    for (const key of keys) {
      const old = before.models[key].cost;
      const current = after?.models[key];
      if (!current || !old || old.input == null || old.output == null) continue;
      prices++;
      if (current.cost?.input == null || current.cost.output == null) lostPrices++;
      for (const field of ['input', 'output'] as const) {
        const prior = old[field];
        const updated = current.cost?.[field];
        if (typeof prior === 'number' && typeof updated === 'number' && prior !== updated &&
            (updated >= prior * 2 || updated <= prior / 2)) {
          changedPrices.push(id + '/' + key + ' ' + field + ' ' + prior + ' -> ' + updated);
        }
      }
      if (Array.isArray(old.tiers) && old.tiers.length && !(Array.isArray(current.cost?.tiers) && current.cost.tiers.length)) lostTiers++;
    }
  }
  if (total && removed >= total / 10) warnings.push('at least 10% of models removed');
  if (prices && lostPrices >= prices / 10) warnings.push('at least 10% of prices removed');
  if (lostTiers) warnings.push(lostTiers + ' models lost context tiers');
  return { removed, lostPrices, changedPrices, warnings };
}
