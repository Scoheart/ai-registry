import { isDeepStrictEqual } from 'node:util';

export type Table = Record<string, unknown>;
export type BaseModels = Record<string, Table>;
export type ModelLinks = Record<string, Record<string, string>>;

export function isTable(value: unknown): value is Table {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

export function validCanonicalModelId(value: unknown) {
  if (typeof value !== 'string' || /[\s\x00-\x1f\x7f-\x9f\\]/u.test(value)) return false;
  const parts = value.split('/');
  return parts.length >= 2 && parts.every((part) => part.length > 0 && part !== '.' && part !== '..');
}

function merge(base: Table, overrides: Table): Table {
  const fields = structuredClone(base);
  for (const [key, value] of Object.entries(overrides)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Reserved model field.');
    const prior = fields[key];
    fields[key] = isTable(value) && isTable(prior) ? merge(prior, value) : value;
  }
  return fields;
}

export function resolveModel(source: Table, bases: BaseModels, label: string): Table {
  const { base_model, base_model_omit, ...overrides } = source;
  if (base_model === undefined && base_model_omit === undefined) return overrides;
  if (typeof base_model !== 'string' || !Object.hasOwn(bases, base_model)) {
    throw new Error(`Unknown base_model in ${label}.`);
  }
  const base = bases[base_model];
  const model = merge(base, overrides);
  if (base_model_omit !== undefined) {
    if (!Array.isArray(base_model_omit) || !base_model_omit.length)
      throw new Error(`Invalid base_model_omit in ${label}.`);
    for (const path of base_model_omit) {
      const keys = typeof path === 'string' ? path.split('.') : [];
      let parent: unknown = model;
      let original: unknown = base;
      for (const key of keys.slice(0, -1)) {
        parent = isTable(parent) && Object.hasOwn(parent, key) ? parent[key] : undefined;
        original = isTable(original) && Object.hasOwn(original, key) ? original[key] : undefined;
      }
      const last = keys.at(-1);
      if (
        !last ||
        !isTable(parent) ||
        !isTable(original) ||
        !Object.hasOwn(original, last) ||
        !Object.hasOwn(parent, last)
      ) {
        throw new Error(`Invalid inherited path in ${label}.`);
      }
      delete parent[last];
    }
  }
  return model;
}

// Compute the inverse of merge for migration and automated edits. An absent field
// in a reviewed record is distinct from zero, false, null and an inherited value.
export function modelOverrides(model: Table, baseId: string, bases: BaseModels): Table {
  if (!Object.hasOwn(bases, baseId)) throw new Error('Unknown base_model.');
  const omissions: string[] = [];
  function diff(base: Table, current: Table, prefix: string): Table {
    const result: Table = {};
    for (const key of Object.keys(base)) {
      if (!Object.hasOwn(current, key)) omissions.push(prefix + key);
    }
    for (const [key, value] of Object.entries(current)) {
      const inherited = base[key];
      if (isDeepStrictEqual(value, inherited)) continue;
      if (isTable(value) && isTable(inherited)) {
        const changed = diff(inherited, value, prefix + key + '.');
        if (Object.keys(changed).length) result[key] = changed;
      } else result[key] = value;
    }
    return result;
  }
  const overrides = diff(bases[baseId], model, '');
  const source = { base_model: baseId, ...(omissions.length ? { base_model_omit: omissions } : {}), ...overrides };
  if (!isDeepStrictEqual(resolveModel(source, bases, baseId), model))
    throw new Error('Model override round trip failed.');
  return source;
}
