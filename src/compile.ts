import { z } from 'zod';

const protocol = z.enum(['openai-compatible', 'openai-responses', 'anthropic', 'gemini', 'gemini-interactions', 'bedrock-converse']);
type Protocol = z.infer<typeof protocol>;

const secretPattern = /\b(?:sk-[A-Za-z0-9_-]{20,}|ops_[A-Za-z0-9_-]{20,})\b/;

// The data compiler needs only URL normalization, without gateway runtime or credentials.
function parsedUrl(value: string): URL {
  if (value.length > 2048 || /[\s\x00-\x1f\\]/u.test(value)) throw new Error('Invalid URL.');
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@') || authority.includes('%')) throw new Error('Invalid URL.');
  const url = new URL(value);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) && authority.split(':')[0] !== url.hostname) throw new Error('Invalid IPv4 address.');
  return url;
}

function normalizedUrl(value: string): string {
  const url = parsedUrl(value);
  if (/[?#]/.test(value)) throw new Error('Invalid upstream URL.');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function originOf(value: string): string {
  return parsedUrl(value).origin;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const sdkProtocols: Record<string, Protocol> = {
  '@ai-sdk/openai-compatible': 'openai-compatible',
  '@ai-sdk/openai': 'openai-compatible',
  '@ai-sdk/anthropic': 'anthropic',
  '@ai-sdk/google': 'gemini',
  '@ai-sdk/amazon-bedrock': 'bedrock-converse',
  '@openrouter/ai-sdk-provider': 'openai-compatible',
};
const protocolSdkDefaults: Record<Protocol, string> = {
  'openai-compatible': '@ai-sdk/openai-compatible',
  'openai-responses': '@ai-sdk/openai',
  anthropic: '@ai-sdk/anthropic',
  gemini: '@ai-sdk/google',
  'gemini-interactions': '@ai-sdk/google',
  'bedrock-converse': '@ai-sdk/amazon-bedrock',
};
const nativeDefaults: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
};

// Keep region and plan variants distinct even where the hostname is shared.
const arcaAliases: ReadonlyMap<string, string> = new Map(Object.entries({
  '302-ai': '302ai',
  'agnes-ai': 'agnes',
  'amd-token-factory': 'amd',
  'amd-token-lab': 'amd-tokenlab',
  'ant-ling': 'bailing',
  charm: 'hyper',
  'cheapllm-shop': 'cheapllm',
  fireworks: 'fireworks-ai',
  'fortytwo-engine': 'fortytwo',
  'gmi-cloud': 'gmicloud',
  huawei: 'huawei-maas',
  'inference-net': 'inference',
  'kilo-gateway': 'kilo',
  'kimi-for-coding': 'kimi-code-plan-cn',
  'kimi-for-coding-global': 'kimi-code-plan-global',
  'lm-studio': 'lmstudio',
  nanogpt: 'nano-gpt',
  'opencode-zen': 'opencode',
  regolo: 'regolo-ai',
  runanywhere: 'wally',
  'sakana-ai': 'sakana',
  scnet: 'scnet-token-plan',
  'stepfun-global': 'stepfun-ai',
  'tencent-token-plan-global': 'tencent-token-plan-intl',
  'tencent-tokenhub-cn': 'tencent-tokenhub',
  together: 'togetherai',
  'unbiased-pareto': 'unbiased',
  'vercel-ai-gateway': 'vercel',
  wafer: 'wafer.ai',
}));

export const catalogSource = z.enum(['models-dev', 'overlay', 'arca', 'arca-saved']);
export type CatalogSource = z.infer<typeof catalogSource>;
const publicCatalogSource = catalogSource.exclude(['arca-saved']);
type Availability = 'ready' | 'needs_url' | 'needs_approval';

const connectionSchema = z.object({
  protocol,
  base_url: z.string().nullable(),
  auth_required: z.boolean().default(true),
});
export type Connection = z.infer<typeof connectionSchema> & { availability?: Availability };
const feedConnectionSchema = connectionSchema.extend({ catalog_pricing: z.literal(false).optional() });
type FeedConnection = z.infer<typeof feedConnectionSchema>;

const modalitiesSchema = z.object({
  input: z.array(z.string()),
  output: z.array(z.string()),
});
type Modalities = z.infer<typeof modalitiesSchema>;

const pricingSchema = z.looseObject({
  input: z.number().nonnegative().optional(),
  output: z.number().nonnegative().optional(),
  cache_read: z.number().nonnegative().optional(),
  cache_write: z.number().nonnegative().optional(),
});

const freeAccessFields = {
  free: z.boolean().nullish(),
  free_until: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullish(),
};

const modelFreeAccessFields = {
  ...freeAccessFields,
  free_conditions: z.string().trim().min(1).nullish(),
};

const catalogModelSchema = z.looseObject({
  ...modelFreeAccessFields,
  id: z.string(),
  name: z.string(),
  context_window: z.number().int().nonnegative().nullish(),
  max_output_tokens: z.number().int().nonnegative().nullish(),
  tools: z.boolean().optional(),
  reasoning: z.boolean().optional(),
  type: z.string().optional(),
  modalities: modalitiesSchema.optional(),
  status: z.string().optional(),
  pricing: pricingSchema.optional(),
});
export type CatalogModel = z.infer<typeof catalogModelSchema>;

const legacyRecordSchema = z.object({
  ...freeAccessFields,
  id: z.string(),
  name: z.string(),
  protocol: protocol.nullish(),
  base_url: z.string().nullish(),
  models: z.array(catalogModelSchema).optional(),
  connections: z.array(connectionSchema).optional(),
  template_id: z.string().optional(),
});
const legacySnapshotSchema = z.object({
  version: z.literal(1),
  owner: z.string().optional(),
  providers: z.array(legacyRecordSchema),
});

const feedModelSchema = z.looseObject({
  ...modelFreeAccessFields,
  id: z.string().optional(),
  name: z.string(),
  limit: z.record(z.string(), z.unknown()).nullish(),
  cost: z.record(z.string(), z.unknown()).nullish(),
  type: z.unknown().optional(),
  tool_call: z.unknown().optional(),
  reasoning: z.unknown().optional(),
  modalities: z.unknown().optional(),
  status: z.unknown().optional(),
});
const feedProviderSchema = z.looseObject({
  ...freeAccessFields,
  id: z.string().optional(),
  name: z.string(),
  npm: z.string().optional(),
  api: z.unknown().optional(),
  connections: z.array(feedConnectionSchema).optional(),
  source: publicCatalogSource.optional(),
  sources: z.array(publicCatalogSource).optional(),
  aliases: z.array(z.string()).optional(),
  search_names: z.array(z.string()).optional(),
  models: z.record(z.string(), feedModelSchema).default({}),
});
const feedSchema = z.record(z.string(), feedProviderSchema);

const overlayModelPatchSchema = z.looseObject({
  ...modelFreeAccessFields,
  _disabled: z.boolean().optional(),
  _existing_only: z.boolean().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  limit: z.record(z.string(), z.unknown()).nullish(),
  cost: z.record(z.string(), z.unknown()).nullish(),
  type: z.unknown().optional(),
  tool_call: z.unknown().optional(),
  reasoning: z.unknown().optional(),
  modalities: z.unknown().optional(),
  status: z.unknown().optional(),
});
const overlayProviderPatchSchema = z.looseObject({
  ...freeAccessFields,
  _disabled: z.boolean().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  npm: z.string().optional(),
  api: z.unknown().optional(),
  connections: z.array(connectionSchema).optional(),
  models: z.record(z.string(), overlayModelPatchSchema).optional(),
});
const overlayMapSchema = z.record(z.string(), overlayProviderPatchSchema);

export type CatalogFeedModel = z.infer<typeof feedModelSchema>;
export type CatalogFeedProvider = z.infer<typeof feedProviderSchema>;
export type CatalogFeed = Record<string, CatalogFeedProvider>;
export type CatalogOverlayMap = Record<string, z.infer<typeof overlayProviderPatchSchema>>;

type FreeAccess = Pick<CatalogFeedProvider, keyof typeof freeAccessFields>;
type ModelFreeAccess = Pick<CatalogFeedModel, keyof typeof modelFreeAccessFields>;

function listingDetails({ free, free_until }: FreeAccess): FreeAccess {
  return {
    ...(free !== undefined ? { free } : {}),
    ...(free_until !== undefined ? { free_until } : {}),
  };
}

function modelFreeAccessDetails(model: ModelFreeAccess): ModelFreeAccess {
  return {
    ...listingDetails(model),
    ...(model.free_conditions !== undefined ? { free_conditions: model.free_conditions } : {}),
  };
}

function baseUrl(value: unknown, allowLoopbackHttp = false): string | null {
  if (typeof value !== 'string' || /[<>{}]|%3[ce]|%7[bd]/i.test(value)) return null;
  if (value.trim() !== value) return null;
  try {
    const normalized = normalizedUrl(value);
    const endpoint = new URL(normalized);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    return endpoint.protocol === 'https:' || (allowLoopbackHttp && loopback) ? normalized : null;
  } catch {
    return null;
  }
}

function normalizeConnections(id: string, provider: {
  npm?: string;
  api?: unknown;
  connections?: FeedConnection[];
}): FeedConnection[] {
  if (provider.connections?.length) {
    const routes: FeedConnection[] = [];
    for (const route of provider.connections) {
      const cleanedUrl = route.base_url === null ? null : baseUrl(route.base_url, true);
      if (route.base_url !== null && cleanedUrl === null) continue;
      const cleaned = { ...route, base_url: cleanedUrl, auth_required: route.protocol !== 'openai-compatible' || route.auth_required };
      if (!routes.some(item => sameConnection(item, cleaned))) routes.push(cleaned);
    }
    return routes;
  }
  const resolvedProtocol = provider.npm && Object.hasOwn(sdkProtocols, provider.npm) ? sdkProtocols[provider.npm] : null;
  if (!resolvedProtocol) return [];
  const rawUrl = provider.api !== undefined ? provider.api : (Object.hasOwn(nativeDefaults, id) ? nativeDefaults[id] : null);
  return [{ protocol: resolvedProtocol, base_url: baseUrl(rawUrl), auth_required: true }];
}

function sameConnection(first: Connection, second: Connection): boolean {
  return first.protocol === second.protocol && first.base_url === second.base_url &&
    first.auth_required === second.auth_required;
}

function verifyEndpointCredentials({ api, connections }: { api?: unknown; connections?: readonly Connection[] }): void {
  for (const endpoint of [api, ...(connections ?? []).map(route => route.base_url)]) {
    if (typeof endpoint !== 'string') continue;
    const url = URL.parse(endpoint);
    if (url?.username || url?.password) throw new Error('Catalog endpoint URLs must not contain credentials.');
  }
}

function legacyToFeed(raw: unknown): CatalogFeed {
  const parsed = legacySnapshotSchema.parse(raw);
  const feed: CatalogFeed = {};
  for (const record of parsed.providers) {
    verifyEndpointCredentials({ api: record.base_url, connections: record.connections });
    const routes: Connection[] = record.connections?.length
      ? record.connections.map((route) => ({ ...route }))
      : record.protocol
        ? [{ protocol: record.protocol, base_url: record.base_url ?? null, auth_required: true }]
        : [];
    const primaryProtocol = record.protocol ?? routes[0]?.protocol ?? null;
    const primaryUrl = record.base_url ?? routes[0]?.base_url ?? null;
    const models: Record<string, CatalogFeedModel> = {};
    for (const model of record.models ?? []) {
      const limit: Record<string, number> = {};
      if (model.context_window != null) limit.context = model.context_window;
      if (model.max_output_tokens != null) limit.output = model.max_output_tokens;
      models[model.id] = {
        ...modelFreeAccessDetails(model),
        id: model.id,
        name: model.name,
        ...(model.tools !== undefined ? { tool_call: model.tools } : {}),
        ...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
        ...(model.type ? { type: model.type } : {}),
        ...(model.modalities ? { modalities: model.modalities } : {}),
        ...(model.status ? { status: model.status } : {}),
        ...(Object.keys(limit).length ? { limit } : {}),
        ...(model.pricing ? { cost: { ...model.pricing } } : {}),
      };
    }
    feed[record.id] = {
      ...listingDetails(record),
      id: record.id,
      name: record.name,
      ...(primaryProtocol ? { npm: protocolSdkDefaults[primaryProtocol] } : {}),
      ...(primaryUrl ? { api: primaryUrl } : {}),
      ...(routes.length ? { connections: routes } : {}),
      models,
    };
  }
  return feed;
}

function parseCatalogInput(value: unknown): CatalogFeed {
  if (isRecord(value) && Object.hasOwn(value, 'version')) {
    if (value.version !== 1) throw new Error('Unsupported model catalog snapshot version.');
    if (Object.hasOwn(value, 'owner') && value.owner !== undefined) {
      throw new Error('Private per-owner catalogs are not supported.');
    }
    return legacyToFeed(value);
  }
  const parsed = feedSchema.safeParse(value);
  if (!parsed.success || !Object.keys(parsed.data).length) {
    throw new Error('Expected a non-empty Models.dev-compatible provider object.');
  }
  return parsed.data;
}

export function parseOverlayInput(value: unknown): CatalogOverlayMap {
  if (isRecord(value) && Object.hasOwn(value, 'version')) {
    if (value.version !== 1) throw new Error('Unsupported model catalog overlay version.');
    if (Object.hasOwn(value, 'owner') && value.owner !== undefined) {
      throw new Error('Private per-owner overlays are not supported.');
    }
    return legacyToFeed(value);
  }
  const parsed = overlayMapSchema.safeParse(value);
  if (!parsed.success) throw new Error('Invalid model catalog overlay.');
  return parsed.data;
}

function endpointOriginChanged(
  id: string,
  prev: CatalogFeedProvider,
  next: CatalogFeedProvider,
): boolean {
  const prevRoutes = normalizeConnections(id, prev).filter(route => route.catalog_pricing !== false);
  const nextRoutes = normalizeConnections(id, next).filter(route => route.catalog_pricing !== false);
  if (!prevRoutes.length) return false;
  const prevOrigins = new Set(prevRoutes.map((r) => r.base_url ? originOf(r.base_url) : null).filter((u): u is string => u !== null));
  if (!prevOrigins.size) return false;
  const nextOrigins = new Set(nextRoutes.map((r) => r.base_url ? originOf(r.base_url) : null).filter((u): u is string => u !== null));
  // Keep inherited pricing when the overlay only adds sibling routes on the same upstream origin
  // (e.g. openai-responses on https://api.openai.com/v1 or deepseek anthropic on https://api.deepseek.com/anthropic).
  if (!nextOrigins.size) return true;
  for (const origin of nextOrigins) {
    if (!prevOrigins.has(origin)) return true;
  }
  return false;
}

function assertNoSecrets(serialized: string): void {
  if (secretPattern.test(serialized)) {
    throw new Error('Catalog output appears to contain a raw API key or service token.');
  }
}

export function compileCatalogFeed(primaryInput: unknown, overlaysInput: CatalogOverlayMap | CatalogOverlayMap[] = [],
  arcaInput?: unknown): CatalogFeed {
  const base = parseCatalogInput(primaryInput);
  const overlays = Array.isArray(overlaysInput) ? overlaysInput : [overlaysInput];
  const merged = new Map<string, CatalogFeedProvider>();
  const disabled = new Set<string>();

  for (const id of Object.keys(base).sort()) {
    const provider = base[id];
    merged.set(id, {
      ...provider,
      id,
      models: { ...provider.models },
    });
  }

  for (const overlay of overlays) {
    const validatedOverlay = parseOverlayInput(overlay);
    for (const id of Object.keys(validatedOverlay).sort()) {
      const patch = validatedOverlay[id];
      if (patch._disabled) {
        merged.delete(id);
        disabled.add(id);
        continue;
      }
      disabled.delete(id);
      const { _disabled: _ignored, models: patchModels, ...patchRest } = patch;
      const current = merged.get(id);
      if (!current) {
        if (!patch.name) throw new Error(`New overlay provider "${id}" must define a name.`);
        const models: Record<string, CatalogFeedModel> = {};
        for (const [modelId, modelPatch] of Object.entries(patchModels ?? {})) {
          if (modelPatch._disabled || modelPatch._existing_only) continue;
          if (!modelPatch.name) throw new Error(`New overlay model "${id}/${modelId}" must define a name.`);
          const { _disabled: _mIgnored, _existing_only: _existingOnly, ...modelFields } = modelPatch;
          models[modelId] = { ...modelFields, id: modelId, name: modelPatch.name };
        }
        merged.set(id, {
          ...patchRest,
          id,
          name: patch.name,
          sources: ['overlay'],
          models,
        });
        continue;
      }

      const nextProviderBase: CatalogFeedProvider = {
        ...current,
        ...patchRest,
        id,
        name: patch.name ?? current.name,
        sources: [...new Set([...(current.sources ?? [current.source ?? 'models-dev']), 'overlay' as const])],
        models: {},
      };
      const endpointChanged = endpointOriginChanged(id, current, nextProviderBase);

      const models: Record<string, CatalogFeedModel> = {};
      for (const [modelId, existing] of Object.entries(current.models)) {
        if (endpointChanged) {
          const { cost: _cost, free: _free, free_until: _freeUntil, free_conditions: _freeConditions, ...rest } = existing;
          models[modelId] = rest;
        } else {
          models[modelId] = { ...existing };
        }
      }

      for (const [modelId, modelPatch] of Object.entries(patchModels ?? {})) {
        if (modelPatch._disabled) {
          delete models[modelId];
          continue;
        }
        const prior = models[modelId];
        if (modelPatch._existing_only && !prior) continue;
        const { _disabled: _mIgnored, _existing_only: _existingOnly, limit: patchLimit, cost: patchCost, modalities: patchModalities, ...modelRest } = modelPatch;
        const name = modelPatch.name ?? prior?.name;
        if (!name) throw new Error(`New overlay model "${id}/${modelId}" must define a name.`);
        const mergedLimit = patchLimit === null
          ? null
          : patchLimit !== undefined
            ? { ...(isRecord(prior?.limit) ? prior.limit : {}), ...patchLimit }
            : prior?.limit;
        const mergedCost = patchCost === null
          ? null
          : patchCost !== undefined
            ? { ...(isRecord(prior?.cost) ? prior.cost : {}), ...patchCost }
            : prior?.cost;
        models[modelId] = {
          ...(prior ?? {}),
          ...modelRest,
          id: modelId,
          name,
          ...(mergedLimit !== undefined ? { limit: mergedLimit } : {}),
          ...(mergedCost !== undefined ? { cost: mergedCost } : {}),
          ...(patchModalities !== undefined ? { modalities: patchModalities } : {}),
        };
      }

      nextProviderBase.models = models;
      merged.set(id, nextProviderBase);
    }
  }

  if (arcaInput !== undefined) {
    const snapshot = legacySnapshotSchema.parse(arcaInput);
    if (snapshot.owner !== undefined) throw new Error('Use public Arca templates for catalog builds.');
    for (const [arcaId, arca] of Object.entries(legacyToFeed(snapshot))) {
      const alias = arcaAliases.get(arcaId);
      const id = !merged.has(arcaId) && alias && (merged.has(alias) || disabled.has(alias)) ? alias : arcaId;
      if (disabled.has(arcaId) || disabled.has(id)) continue;
      const current = merged.get(id);
      const connections = current ? normalizeConnections(id, current) : [];
      for (const route of normalizeConnections(arcaId, arca)) {
        if (!connections.some(entry => sameConnection(entry, route))) {
          connections.push({ ...route, catalog_pricing: false });
        }
      }
      connections.sort((left, right) => Number(left.base_url === null) - Number(right.base_url === null));
      merged.set(id, {
        ...listingDetails(arca),
        ...(current ?? arca),
        id,
        connections,
        sources: [...new Set([...(current ? current.sources ?? [current.source ?? 'models-dev'] : []), 'arca' as const])],
        aliases: [...new Set([...(current?.aliases ?? []), ...(id === arcaId ? [] : [arcaId])])],
        search_names: [...new Set([...(current?.search_names ?? []), arca.name])],
      });
    }
  }

  const ordered: CatalogFeed = {};
  for (const id of [...merged.keys()].sort()) {
    const provider = merged.get(id)!;
    const orderedModels: Record<string, CatalogFeedModel> = {};
    for (const modelId of Object.keys(provider.models).sort()) {
      orderedModels[modelId] = provider.models[modelId];
    }
    ordered[id] = { ...provider, id, models: orderedModels };
  }

  if (!Object.keys(ordered).length || !Object.values(ordered).some((p) => Object.keys(p.models).length > 0)) {
    throw new Error('Compiled model catalog must contain at least one provider with models.');
  }

  // Validate compiled output against the Models.dev-compatible feed schema.
  const validated = feedSchema.parse(ordered);
  for (const entry of Object.values(validated)) verifyEndpointCredentials(entry);
  assertNoSecrets(JSON.stringify(validated));
  return validated;
}
