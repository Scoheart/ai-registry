import { isIP } from 'node:net';
import { compileCatalogFeed, parseOverlayInput } from './compile.ts';
import type { CatalogFeed, CatalogFeedModel, CatalogFeedProvider } from './compile.ts';

const localHost = /(^|\.)(localhost|local|lan|internal|home|invalid|test|onion|ts\.net)\.?$/i;

function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || /[\s\\]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  if (!url.hostname.includes('.') || isIP(url.hostname.replace(/^\[|\]$/g, '')) || localHost.test(url.hostname)) return null;
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function numericMap(value: Record<string, unknown> | null | undefined) {
  return value == null ? value : Object.fromEntries(Object.entries(value).filter(([, entry]) =>
    typeof entry === 'number' && Number.isFinite(entry) && entry >= 0));
}

function publicModel(id: string, model: CatalogFeedModel): CatalogFeedModel {
  const modalities = model.modalities;
  return {
    id,
    name: model.name,
    ...(model.free !== undefined ? { free: model.free } : {}),
    ...(model.free_until !== undefined ? { free_until: model.free_until } : {}),
    ...(model.free_conditions !== undefined ? { free_conditions: model.free_conditions } : {}),
    ...(model.limit !== undefined ? { limit: numericMap(model.limit) } : {}),
    ...(model.cost !== undefined ? { cost: numericMap(model.cost) } : {}),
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

function publicProvider(id: string, provider: CatalogFeedProvider): CatalogFeedProvider {
  return {
    id,
    name: provider.name,
    ...(provider.npm ? { npm: provider.npm } : {}),
    ...(provider.api !== undefined ? { api: publicUrl(provider.api) } : {}),
    ...(provider.connections ? { connections: provider.connections.map((connection) => ({
      ...connection,
      base_url: publicUrl(connection.base_url),
    })) } : {}),
    ...(provider.aliases?.length ? { aliases: provider.aliases } : {}),
    ...(provider.search_names?.length ? { search_names: provider.search_names } : {}),
    ...(provider.sources?.length ? { sources: provider.sources } : {}),
    ...(provider.source ? { source: provider.source } : {}),
    ...(provider.free !== undefined ? { free: provider.free } : {}),
    ...(provider.free_until !== undefined ? { free_until: provider.free_until } : {}),
    models: Object.fromEntries(Object.entries(provider.models).map(([modelId, model]) => [modelId, publicModel(modelId, model)])),
  };
}

export function compilePublicCatalog(primary: unknown, overrides: unknown, arca: unknown): CatalogFeed {
  const seed = compileCatalogFeed(primary, [], arca);
  const compiled = compileCatalogFeed(seed, parseOverlayInput(overrides), arca);
  return Object.fromEntries(Object.entries(compiled).map(([id, provider]) => [id, publicProvider(id, provider)]));
}
