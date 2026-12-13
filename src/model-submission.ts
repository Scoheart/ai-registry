import { z } from 'zod';
import { normalizeConnections, parseOverlayInput, type CatalogOverlayMap } from './compile.ts';
import { lintModelOverlay } from './model-lint.ts';
import { publicPageUrl } from './public-catalog.ts';

const submission = z.strictObject({
  provider_id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/).max(100),
  sources: z.array(z.string().max(2048)).min(1).max(8),
  patch: z.record(z.string(), z.unknown()),
});

export function prepareModelSubmission(original: string, input: unknown) {
  const parsed = submission.safeParse(input);
  if (!parsed.success) throw new Error('Expected a provider ID, public source URLs and one provider patch.');
  const { provider_id: requestedId, sources, patch } = parsed.data;
  for (const source of sources) {
    const url = URL.parse(source);
    if (!url || url.search || !publicPageUrl(source.split('#')[0])) {
      throw new Error('Source links must be public HTTPS official documentation URLs without query data.');
    }
  }
  lintModelOverlay(original);
  const existing = JSON.parse(original) as CatalogOverlayMap;
  const aliases = Object.hasOwn(existing, requestedId) ? [] : Object.keys(existing)
    .filter(key => existing[key].aliases?.includes(requestedId));
  if (aliases.length > 1) throw new Error(`Provider alias "${requestedId}" matches multiple providers.`);
  const id = aliases[0] ?? requestedId;
  const normalized = id !== requestedId && patch.id === requestedId ? { ...patch, id } : patch;
  const updates = parseOverlayInput({ [id]: normalized })[id];
  if (updates._disabled || Object.values(updates.models ?? {}).some(model => model._disabled)) {
    throw new Error('Provider submissions add or update records. Handle exclusions as reviewed catalog edits.');
  }
  const prior = existing[id];
  if (prior?._disabled || Object.keys(updates.models ?? {}).some(key => prior?.models?.[key]?._disabled)) {
    throw new Error('Discovery cannot override a reviewed exclusion.');
  }
  const candidate = { ...prior, ...updates };
  if (!candidate._existing_only && candidate.api && Object.keys(updates.models ?? {}).length &&
      !normalizeConnections(id, candidate).length) {
    throw new Error('Provide an explicit protocol connection for a new model endpoint.');
  }
  const models = { ...prior?.models };
  for (const [modelId, update] of Object.entries(updates.models ?? {})) {
    const model = models[modelId];
    models[modelId] = { ...model, ...update };
    for (const field of ['limit', 'cost'] as const) {
      const value = update[field];
      if (value) models[modelId][field] = { ...model?.[field], ...value };
    }
  }
  // Discovery submissions can add connections. Keep the registered route settings and docs.
  const connections = [...(prior?.connections ?? [])];
  for (const route of updates.connections ?? []) {
    const base = route.base_url?.replace(/\/+$/, '');
    if (!connections.some(existing => existing.protocol === route.protocol &&
        existing.base_url?.replace(/\/+$/, '') === base)) {
      connections.push(route);
    }
  }
  const merged = { ...existing, [id]: {
    ...prior, ...updates,
    ...(prior?.doc ? { doc: prior.doc } : {}),
    ...(prior?.connections || updates.connections ? { connections } : {}),
    ...(prior?.models || updates.models ? { models } : {}),
  } };
  const overlay = JSON.stringify(merged, null, 2) + '\n';
  lintModelOverlay(overlay);
  return { id, overlay, sources: [...new Set(sources)] };
}
