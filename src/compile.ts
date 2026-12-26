import { z } from 'zod';

const protocol = z.enum(['openai-compatible', 'openai-responses', 'anthropic', 'gemini', 'gemini-interactions', 'bedrock-converse']);
type Protocol = z.infer<typeof protocol>;

export const secretPattern = /\b(?:sk-|gsk_|opsa_|ops_|ghp_|github_pat_)[A-Za-z0-9_-]{20,}/i;
const iconFilePattern = /^[a-z0-9][a-z0-9._-]{0,119}\.(?:png|svg|webp|ico)$/i;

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

export const catalogSource = z.enum(['models-dev', 'overlay']);
export type CatalogSource = z.infer<typeof catalogSource>;

const connectionSchema = z.object({
  protocol,
  base_url: z.string().nullable(),
  auth_required: z.boolean().default(true),
});
export type Connection = z.infer<typeof connectionSchema>;
const feedConnectionSchema = connectionSchema.extend({ catalog_pricing: z.literal(false).optional() });
type FeedConnection = z.infer<typeof feedConnectionSchema>;

const freeAccessFields = {
  free: z.boolean().nullish(),
  free_until: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullish(),
};
export const freeAccessSchema = z.object(freeAccessFields);

const modelFreeAccessFields = {
  ...freeAccessFields,
  free_conditions: z.string().trim().min(1).nullish(),
};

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
  models_url: z.string().nullish(),
  api_key_url: z.string().nullish(),
  doc: z.string().nullish(),
  icon: z.string().regex(iconFilePattern).nullish(),
  connections: z.array(feedConnectionSchema).optional(),
  source: catalogSource.optional(),
  sources: z.array(catalogSource).optional(),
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
  _existing_only: z.boolean().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  npm: z.string().optional(),
  api: z.unknown().optional(),
  models_url: z.string().nullish(),
  api_key_url: z.string().nullish(),
  doc: z.string().nullish(),
  icon: z.string().regex(iconFilePattern).nullish(),
  connections: z.array(feedConnectionSchema.strict()).optional(),
  aliases: z.array(z.string()).optional(),
  search_names: z.array(z.string()).optional(),
  models: z.record(z.string(), overlayModelPatchSchema).optional(),
});
const overlayMapSchema = z.record(z.string(), overlayProviderPatchSchema);

export type CatalogFeedModel = z.infer<typeof feedModelSchema>;
export type CatalogFeedProvider = z.infer<typeof feedProviderSchema>;
export type CatalogFeed = Record<string, CatalogFeedProvider>;
export type CatalogOverlayMap = Record<string, z.infer<typeof overlayProviderPatchSchema>>;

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

export function normalizeConnections(id: string, provider: {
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

function verifyEndpointCredentials({
  api,
  models_url,
  api_key_url,
  doc,
  connections,
}: {
  api?: unknown;
  models_url?: unknown;
  api_key_url?: unknown;
  doc?: unknown;
  connections?: readonly Connection[];
}): void {
  for (const endpoint of [api, models_url, api_key_url, doc, ...(connections ?? []).map(route => route.base_url)]) {
    if (typeof endpoint !== 'string') continue;
    const url = URL.parse(endpoint);
    if (url?.username || url?.password) throw new Error('Catalog endpoint URLs must not contain credentials.');
  }
}

function parseCatalogInput(value: unknown): CatalogFeed {
  const parsed = feedSchema.safeParse(value);
  if (!parsed.success || !Object.keys(parsed.data).length) {
    throw new Error('Expected a non-empty Models.dev-compatible provider object.');
  }
  return parsed.data;
}

export function parseOverlayInput(value: unknown): CatalogOverlayMap {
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

export function compileCatalogFeed(primaryInput: unknown, overlaysInput: CatalogOverlayMap | CatalogOverlayMap[] = []): CatalogFeed {
  const base = parseCatalogInput(primaryInput);
  const overlays = Array.isArray(overlaysInput) ? overlaysInput : [overlaysInput];
  const merged = new Map<string, CatalogFeedProvider>();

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
        continue;
      }
      const { _disabled: _ignored, _existing_only: existingOnly, models: patchModels, aliases: patchAliases, search_names: patchSearchNames, ...patchRest } = patch;
      const current = merged.get(id);
      if (!current) {
        if (existingOnly) continue;
        if (!patch.name) throw new Error(`New overlay provider "${id}" must define a name.`);
        const models: Record<string, CatalogFeedModel> = {};
        for (const [modelId, modelPatch] of Object.entries(patchModels ?? {})) {
          if (modelPatch._disabled || modelPatch._existing_only) continue;
          if (!modelPatch.name) throw new Error(`New overlay model "${id}/${modelId}" must define a name.`);
          const { _disabled: _mIgnored, _existing_only: _existingOnly, ...modelFields } = modelPatch;
          models[modelId] = { ...modelFields, id: modelId, name: modelPatch.name };
        }
        const routes = patchRest.connections?.length
          ? normalizeConnections(id, patchRest).sort((left, right) => Number(left.base_url === null) - Number(right.base_url === null))
          : undefined;
        const primaryProtocol = routes?.[0]?.protocol;
        merged.set(id, {
          ...patchRest,
          id,
          name: patch.name,
          ...(!patchRest.npm && primaryProtocol ? { npm: protocolSdkDefaults[primaryProtocol] } : {}),
          ...(routes ? { connections: routes } : {}),
          ...(patchAliases?.length ? { aliases: [...new Set(patchAliases)] } : {}),
          ...(patchSearchNames?.length ? { search_names: [...new Set(patchSearchNames)] } : {}),
          sources: ['overlay'],
          models,
        });
        continue;
      }

      const mergedConnections = patchRest.connections !== undefined
        ? normalizeConnections(id, { ...current, ...patchRest }).sort((left, right) => Number(left.base_url === null) - Number(right.base_url === null))
        : current.connections;
      const mergedAliases = patchAliases?.length || current.aliases?.length
        ? [...new Set([...(current.aliases ?? []), ...(patchAliases ?? [])])]
        : undefined;
      const mergedSearchNames = patchSearchNames?.length || current.search_names?.length
        ? [...new Set([...(current.search_names ?? []), ...(patchSearchNames ?? [])])]
        : undefined;

      const nextProviderBase: CatalogFeedProvider = {
        ...current,
        ...patchRest,
        id,
        name: patch.name ?? current.name,
        ...(mergedConnections !== undefined ? { connections: mergedConnections } : {}),
        ...(mergedAliases !== undefined ? { aliases: mergedAliases } : {}),
        ...(mergedSearchNames !== undefined ? { search_names: mergedSearchNames } : {}),
        sources: [...new Set([...(current.sources ?? [current.source ?? 'models-dev']), 'overlay' as const])],
        models: {},
      };
      const endpointChanged = endpointOriginChanged(id, current, nextProviderBase);

      if (endpointChanged) {
        if (!Object.hasOwn(patch, 'models_url')) delete nextProviderBase.models_url;
      }
      const models: Record<string, CatalogFeedModel> = {};
      for (const [modelId, existing] of Object.entries(current.models)) {
        if (endpointChanged) {
          // An inherited per-model endpoint belongs to the former provider.
          const { cost: _cost, free: _free, free_until: _freeUntil, free_conditions: _freeConditions,
            provider: _provider, experimental: _experimental, ...rest } = existing;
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

  const ordered: CatalogFeed = {};
  for (const id of [...merged.keys()].sort()) {
    const provider = merged.get(id)!;
    const orderedModels: Record<string, CatalogFeedModel> = {};
    for (const modelId of Object.keys(provider.models).sort()) {
      orderedModels[modelId] = provider.models[modelId];
    }
    // Ignore legacy provider declarations. Only model deployments declare free access.
    const { free: _free, free_until: _freeUntil, ...metadata } = provider;
    ordered[id] = { ...metadata, id, models: orderedModels };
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
