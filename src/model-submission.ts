import { isDeepStrictEqual } from 'node:util';

import { z } from 'zod';

import { normalizeConnections, parseOverlayInput, type CatalogOverlayMap } from './compile.ts';
import { isTable, resolveModel, type ModelLinks, type BaseModels } from './model-inheritance.ts';
import { lintModelOverlay } from './model-lint.ts';
import { publicPageUrl } from './public-catalog.ts';

const submission = z.strictObject({
  provider_id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]*$/)
    .max(100),
  sources: z.array(z.string().max(2048)).min(1).max(8),
  patch: z.record(z.string(), z.unknown()),
});

export function prepareModelSubmission(
  existing: CatalogOverlayMap,
  input: unknown,
  catalog?: { links: ModelLinks; bases: BaseModels },
) {
  const parsed = submission.safeParse(input);
  if (!parsed.success) throw new Error('Expected a provider ID, public source URLs and one provider patch.');
  const { provider_id: requestedId, sources, patch } = parsed.data;
  for (const source of sources) {
    const url = URL.parse(source);
    if (!url || url.search || !publicPageUrl(source.split('#')[0])) {
      throw new Error('Source links must be public HTTPS official documentation URLs without query data.');
    }
  }
  const aliases = Object.hasOwn(existing, requestedId)
    ? []
    : Object.keys(existing).filter((key) => existing[key].aliases?.includes(requestedId));
  if (aliases.length > 1) throw new Error(`Provider alias "${requestedId}" matches multiple providers.`);
  const id = aliases[0] ?? requestedId;
  const normalized: Record<string, unknown> = {
    ...patch,
    ...(id !== requestedId && patch.id === requestedId ? { id } : {}),
  };
  if (['constructor', 'prototype', '__proto__'].includes(id)) throw new Error('Reserved provider ID.');
  const prior = existing[id];
  const links: Record<string, string> = Object.assign(Object.create(null), catalog?.links[id]);
  if (isTable(normalized.models)) {
    const entries = { ...normalized.models };
    for (const [key, model] of Object.entries(entries)) {
      if (!isTable(model) || (!Object.hasOwn(model, 'base_model') && !Object.hasOwn(model, 'base_model_omit')))
        continue;
      if (Object.hasOwn(prior?.models ?? {}, key)) {
        // An ordinary patch may not silently reparent a reviewed deployment or restore omitted fields.
        if (typeof model.base_model !== 'string' || model.base_model !== links[key]) {
          throw new Error('Edit the model TOML directly to change an existing base or omissions.');
        }
        const { base_model, base_model_omit, ...changes } = model;
        if (base_model_omit !== undefined) {
          const previous = prior.models![key];
          const resolved = resolveModel(model, catalog!.bases, key);
          if (!isDeepStrictEqual(previous, resolved)) throw new Error('Review changes to omitted fields in TOML.');
          entries[key] = resolved;
          continue;
        }
        entries[key] = changes;
      } else {
        entries[key] = resolveModel(model, catalog?.bases ?? {}, id + '/' + key);
        links[key] = model.base_model as string;
      }
    }
    normalized.models = entries;
  }
  const updates = parseOverlayInput({ [id]: normalized })[id];
  if (updates._disabled || Object.values(updates.models ?? {}).some((model) => model._disabled)) {
    throw new Error('Provider submissions add or update records. Handle exclusions as reviewed catalog edits.');
  }
  if (prior?._disabled || Object.keys(updates.models ?? {}).some((key) => prior?.models?.[key]?._disabled)) {
    throw new Error('Discovery cannot override a reviewed exclusion.');
  }
  const candidate = { ...prior, ...updates };
  if (
    !candidate._existing_only &&
    candidate.api &&
    Object.keys(updates.models ?? {}).length &&
    !normalizeConnections(id, candidate).length
  ) {
    throw new Error('Provide an explicit protocol connection for a new model endpoint.');
  }
  const models = { ...prior?.models };
  for (const [modelId, update] of Object.entries(updates.models ?? {})) {
    if (['constructor', 'prototype', '__proto__'].includes(modelId)) throw new Error('Reserved model ID.');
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
    if (
      !connections.some(
        (existing) => existing.protocol === route.protocol && existing.base_url?.replace(/\/+$/, '') === base,
      )
    ) {
      connections.push(route);
    }
  }
  const merged = {
    ...existing,
    [id]: {
      ...prior,
      ...updates,
      ...(prior?.doc ? { doc: prior.doc } : {}),
      ...(prior?.connections || updates.connections ? { connections } : {}),
      ...(prior?.models || updates.models ? { models } : {}),
    },
  };
  const overlay = lintModelOverlay(merged);
  return { id, overlay, links, sources: [...new Set(sources)] };
}
