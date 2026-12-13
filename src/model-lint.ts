import { isIP } from 'node:net';
import { parseTree, type Node } from 'jsonc-parser';
import { parseOverlayInput, secretPattern, type CatalogOverlayMap } from './compile.ts';
import { hasCredentialQuery, isDocumentationUrl, publicCost } from './public-catalog.ts';

const providerFields = new Set([
  'id', 'name', 'npm', 'api', 'doc', 'homepage', 'api_key_url', 'models_url', 'icon', 'connections',
  'aliases', 'search_names', 'models', 'free', 'free_until', '_disabled', '_existing_only',
]);
const modelFields = new Set([
  'id', 'name', 'limit', 'cost', 'type', 'status', 'tool_call', 'reasoning', 'modalities',
  'free', 'free_until', 'free_conditions', '_disabled', '_existing_only',
]);
const routeFields = new Set(['protocol', 'base_url', 'auth_required', 'catalog_pricing']);
const limitFields = new Set(['context', 'input', 'output']);
const pageFields = ['doc', 'homepage', 'api_key_url'] as const;
const reserved = new Set(['__proto__', 'constructor', 'prototype']);
const localHost = /(^|\.)(localhost|local|lan|internal|home|invalid|test|onion|ts\.net)\.?$/i;

function sourcePath(keys: string[]): string {
  return keys.map(key => `[${JSON.stringify(key)}]`).join('') || 'overlay';
}

function syntaxIssues(node: Node, keys: string[], issues: string[]): void {
  if (node.type === 'array') {
    node.children?.forEach((child, index) => syntaxIssues(child, [...keys, String(index)], issues));
    return;
  }
  if (node.type !== 'object') return;
  const seen = new Set<string>();
  for (const property of node.children ?? []) {
    const [key, value] = property.children ?? [];
    if (typeof key?.value !== 'string' || !value) continue;
    const next = [...keys, key.value];
    if (seen.has(key.value)) issues.push(`Duplicate key at ${sourcePath(next)}.`);
    if (reserved.has(key.value)) issues.push(`Reserved key at ${sourcePath(next)}.`);
    seen.add(key.value);
    syntaxIssues(value, next, issues);
  }
}

function checkFields(value: Record<string, unknown>, permitted: Set<string>, keys: string[], issues: string[]): void {
  for (const field of Object.keys(value)) {
    if (!permitted.has(field)) issues.push(`Unsupported catalog field at ${sourcePath([...keys, field])}.`);
  }
}

function checkName(name: string | undefined, required: boolean, keys: string[], issues: string[]): void {
  if ((required || name !== undefined) && !name?.trim()) {
    issues.push(`A nonempty name is required at ${sourcePath([...keys, 'name'])}.`);
  }
}

function checkUrl(value: unknown, keys: string[], kind: 'api' | 'route' | 'page', issues: string[]): void {
  if (value == null) return;
  // Provider API templates remain source metadata; the public compiler omits them as callable routes.
  const rendered = typeof value === 'string' && kind === 'api' ? value.replace(/\{[A-Za-z0-9_-]+\}/g, 'template') : value;
  const locator = sourcePath(keys);
  if (typeof rendered !== 'string' || rendered.length > 2048 || /[\s\x00-\x1f\\<>{}]/u.test(rendered)) {
    issues.push(`Invalid URL at ${locator}.`);
    return;
  }
  const url = URL.parse(rendered);
  if (!url || !['https:', 'http:'].includes(url.protocol)) {
    issues.push(`An HTTP(S) URL is required at ${locator}.`);
    return;
  }
  if (url.username || url.password || hasCredentialQuery(url, kind === 'page')) {
    issues.push(`URL contains credentials at ${locator}.`);
    return;
  }
  if (kind !== 'page' && isDocumentationUrl(url)) {
    issues.push(`Endpoint at ${locator} points to a documentation file.`);
    return;
  }
  if (url.hash || (kind !== 'page' && url.search)) {
    issues.push(`Unexpected URL query or fragment at ${locator}.`);
    return;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const loopbackTemplate = kind !== 'page' && url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(host);
  if (!loopbackTemplate && (!host.includes('.') || isIP(host) || localHost.test(host) || (kind !== 'api' && url.protocol !== 'https:'))) {
    issues.push(`A public HTTPS destination is required at ${locator}.`);
  }
}

function checkModels(provider: CatalogOverlayMap[string], id: string, issues: string[]): void {
  for (const [modelId, model] of Object.entries(provider.models ?? {})) {
    const keys = [id, 'models', modelId];
    const modelPath = sourcePath(keys);
    checkFields(model, modelFields, keys, issues);
    if (!modelId || modelId !== modelId.trim() || /[\x00-\x1f\x7f]/u.test(modelId)) issues.push(`Invalid model key at ${modelPath}.`);
    if (model.id !== undefined && model.id !== modelId) issues.push(`Model id must match its key at ${modelPath}["id"].`);
    checkName(model.name, !provider._existing_only && !model._existing_only && !model._disabled, keys, issues);
    for (const capability of ['tool_call', 'reasoning'] as const) {
      if (model[capability] !== undefined && typeof model[capability] !== 'boolean') issues.push(`Expected a boolean at ${sourcePath([...keys, capability])}.`);
    }
    for (const attribute of ['type', 'status'] as const) {
      const value = model[attribute];
      if (value !== undefined && (typeof value !== 'string' || !value.trim())) issues.push(`Expected a label at ${sourcePath([...keys, attribute])}.`);
    }
    if (model.modalities !== undefined && model.modalities !== null) {
      const modes = model.modalities as { input?: unknown; output?: unknown };
      if (!modes || ![modes.input, modes.output].every(group => Array.isArray(group) && group.every(value => typeof value === 'string' && value.trim()))) {
        issues.push(`Expected input and output modality arrays at ${modelPath}["modalities"].`);
      }
    }
    for (const [key, count] of Object.entries(model.limit ?? {})) {
      if (!limitFields.has(key) || typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) {
        issues.push(`Expected a positive integer token limit at ${sourcePath([...keys, 'limit', key])}.`);
      }
    }
    const context = model.limit?.context;
    for (const key of ['input', 'output'] as const) {
      const count = model.limit?.[key];
      if (typeof context === 'number' && typeof count === 'number' && count > context) {
        issues.push(`Token limit cannot exceed context at ${sourcePath([...keys, 'limit', key])}.`);
      }
    }
    try {
      publicCost(model.cost);
    } catch {
      issues.push(`Invalid context pricing at ${modelPath}["cost"].`);
    }
    for (const [key, price] of Object.entries(model.cost ?? {})) {
      if (key === 'tiers' || key === 'context_over_200k') continue;
      if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
        issues.push(`Expected a finite nonnegative price at ${sourcePath([...keys, 'cost', key])}.`);
      }
    }
  }
}

export function lintModelOverlay(text: string): CatalogOverlayMap {
  if (secretPattern.test(text)) throw new Error('Model overlay appears to contain a raw API key or service token.');
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('Model overlay must be valid JSON.');
  }
  const syntax = parseTree(text);
  const issues: string[] = [];
  if (syntax) syntaxIssues(syntax, [], issues);
  if (issues.length) throw new Error(issues.join('\n'));
  const overlay = parseOverlayInput(input);
  const aliases = new Set<string>();
  for (const [id, provider] of Object.entries(overlay)) {
    checkFields(provider, providerFields, [id], issues);
    for (const alias of provider.aliases ?? []) {
      if (!alias.trim() || alias !== alias.trim() || aliases.has(alias) || Object.hasOwn(overlay, alias)) {
        issues.push('Invalid or conflicting provider alias at ' + sourcePath([id, 'aliases']) + '.');
      }
      aliases.add(alias);
    }
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id)) issues.push(`Invalid provider key at ${sourcePath([id])}.`);
    if (provider.id !== undefined && provider.id !== id) issues.push(`Provider id must match its key at ${sourcePath([id, 'id'])}.`);
    checkName(provider.name, !provider._existing_only && !provider._disabled, [id], issues);
    checkUrl(provider.api, [id, 'api'], 'api', issues);
    checkUrl(provider.models_url, [id, 'models_url'], 'route', issues);
    for (const key of pageFields) checkUrl(provider[key], [id, key], 'page', issues);
    for (const [index, route] of (provider.connections ?? []).entries()) {
      const keys = [id, 'connections', String(index)];
      checkFields(route, routeFields, keys, issues);
      checkUrl(route.base_url, [...keys, 'base_url'], 'route', issues);
    }
    checkModels(provider, id, issues);
  }
  if (issues.length) throw new Error(issues.join('\n'));
  return overlay;
}
