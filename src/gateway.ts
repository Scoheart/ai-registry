import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import type { readAgentConfig } from './agent-config.ts';
import { publicPageUrl, publicUrl } from './shared/url.ts';

type Agents = Awaited<ReturnType<typeof readAgentConfig>>;
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const label = z
  .string()
  .min(1)
  .max(2400)
  .refine(
    (v) =>
      !/(?:\/Users\/|\/home\/|\/private\/|https?:\/\/|[\r\n\u0000]|[\w.+-]+@[\w.-]+\.[a-z]+|bearer\s+\S+|(?:api[_-]?key|password|token)\s*[=:]\s*\S+|(?:sk-|ghp_)[\w-]{12,})/i.test(
        v,
      ),
  );
const docs = z.string().refine((s) => publicPageUrl(s.split('#')[0]) !== null);
const page = z.string().refine((raw) => {
  if (!/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(raw) || /[\s\\<>\x00-\x1f]/u.test(raw) || raw.length > 2048)
    return false;
  const u = URL.parse(raw);
  if (!u || !publicPageUrl(raw.split('#')[0]) || u.port || !/\.[a-z]{2,}$/i.test(u.hostname)) return false;
  return (
    !u.search ||
    (u.hostname === 'play.google.com' && /^\?id=[\w.]+$/.test(u.search)) ||
    (u.hostname === 'qoder.com' && u.search === '?product=qoderwake') ||
    (u.hostname === 'marketplace.visualstudio.com' && /^\?itemName=[\w.-]+$/.test(u.search))
  );
});
const resources = z.strictObject({
  website: page,
  access: z.strictObject({ kind: z.enum(['download', 'install', 'readme', 'web', 'product', 'directory']), url: page }),
  docs: page,
  github: page.regex(/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/).nullable(),
  guides: z.partialRecord(z.enum(['models', 'mcp', 'skills', 'subagents', 'hooks', 'startup', 'plugins']), page),
});
const metadata = { id, name: label, summary: label };
const template = z.discriminatedUnion('category', [
  z.strictObject({ ...metadata, category: z.enum(['skills', 'subagents', 'startup']), instructions: label }),
  z.strictObject({
    ...metadata,
    category: z.literal('hooks'),
    event: z.literal('Stop'),
    command: z.enum(['git diff --check', 'git status --short']),
  }),
  z.strictObject({
    ...metadata,
    category: z.literal('plugins'),
    host: z.enum(['codex', 'claude', 'opencode']),
    selector: z.string().regex(/^[a-z0-9-]+(?:@[a-z0-9-]+)?$/),
    source: docs,
  }),
]);
const discovery = z.strictObject({
  name: label,
  category: z.enum(['ide', 'client', 'framework', 'web', 'agent-platform', 'coding-agent', 'cli', 'desktop', 'plugin']),
  docs,
  evidence: z.enum(['official', 'official-source', 'catalog', 'acp-registry']),
  verified_at: z.iso.date(),
  probes: z
    .array(
      z.strictObject({ kind: z.literal('path'), path: z.string().regex(/^~?\/Applications\/[a-zA-Z0-9 ._-]+\.app$/) }),
    )
    .optional(),
});
const path = z
  .string()
  .regex(/^\/[a-zA-Z0-9{}:/_-]*$/)
  .refine((p) => !p.includes('//'));
const providerID = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/);
const loopback = z.string().regex(/^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\/v1$/);
const provider = z.strictObject({
  kind: providerID.optional(),
  display_name: label.optional(),
  category: z.enum(['official', 'local', 'custom']).optional(),
  discovery: z.enum(['static', 'live', 'manual']).optional(),
  portal_kind: z.enum(['api-key', 'setup']).optional(),
  auth: z.enum(['none', 'optional']).optional(),
  default_protocol: id.optional(),
  local_base_url: loopback.optional(),
  origin: z
    .string()
    .refine((v) => publicUrl(v) === v && new URL(v).origin === v)
    .optional(),
  base_paths: z.record(id, path).optional(),
  endpoint_paths: z.record(id, path).optional(),
  setup: z
    .strictObject({
      hint: id,
      base_url_placeholder: z.union([
        loopback,
        z
          .string()
          .refine(
            (v) =>
              /^https:\/\/[a-z0-9._<>/-]+$/i.test(v) &&
              (v === 'https://<your-fugu-endpoint>' || publicUrl(v.replaceAll(/<[a-z_-]+>/g, 'example')) !== null),
          ),
      ]),
    })
    .optional(),
  seed: z
    .array(
      z.union([label, z.strictObject({ id: label, name: label.optional(), context: z.int().positive().optional() })]),
    )
    .optional(),
});
const schema = z.strictObject({
  version: z.literal(1),
  discovery: z.record(id, discovery),
  links: z.record(id, resources),
  backends: z.record(id, z.strictObject({ agent: id, label })),
  protocols: z.array(z.strictObject({ id, label, endpoint_path: path })).min(1),
  providers: z.record(providerID, provider),
  templates: z.array(template).min(1),
});

export function compileGateway(input: unknown, agents: Agents) {
  const result = schema.parse(input);
  const ids = new Set(agents.agents.map((a) => a.id));
  for (const key of Object.keys(result.discovery)) {
    if (ids.has(key)) throw new Error('Discovery identity already has a native profile');
    ids.add(key);
  }
  if (Object.keys(result.links).length !== ids.size || [...ids].some((key) => !Object.hasOwn(result.links, key)))
    throw new Error('Agent link coverage mismatch');
  for (const item of agents.agents) {
    const guides = result.links[item.id].guides;
    guides.mcp ??= page.parse(item.docs);
    for (const key of ['skills', 'subagents'] as const) {
      const guide = item.capabilities[key]?.docs;
      if (guide) guides[key] ??= page.parse(guide);
    }
  }
  const targets = new Set<string>();
  for (const row of Object.values(result.backends)) {
    if (!ids.has(row.agent) || targets.has(row.agent)) throw new Error('Unknown or duplicate backend target');
    targets.add(row.agent);
  }
  const protocols = new Set(result.protocols.map((p) => p.id));
  if (protocols.size !== result.protocols.length) throw new Error('Duplicate protocol');
  for (const row of Object.values(result.providers)) {
    for (const key of [
      row.default_protocol,
      ...Object.keys(row.base_paths ?? {}),
      ...Object.keys(row.endpoint_paths ?? {}),
    ])
      if (key && !protocols.has(key)) throw new Error('Unsupported protocol');
    const seeds = row.seed?.map((s) => (typeof s === 'string' ? s : s.id)) ?? [];
    if (new Set(seeds).size !== seeds.length) throw new Error('Duplicate seed');
  }
  const keys = new Set<string>();
  for (const item of result.templates) {
    if (keys.has(item.id)) throw new Error('Duplicate template');
    keys.add(item.id);
    if (item.category === 'plugins') {
      const [name, market] = item.selector.split('@');
      const valid =
        item.host === 'opencode'
          ? !market && item.source === 'https://www.npmjs.com/package/' + name
          : item.host === 'codex'
            ? market === 'openai-curated' && item.source === 'https://github.com/openai/plugins'
            : market === 'claude-plugins-official' &&
              item.source === 'https://github.com/anthropics/claude-plugins-official';
      if (!valid || !Object.hasOwn(agents.plugin_hosts, item.host)) throw new Error('Invalid plugin source');
    }
  }
  return result;
}

export async function readGateway(root: string, agents: Agents) {
  const fields = await Promise.all(
    ['discovery', 'links', 'backends', 'protocols', 'providers', 'templates'].map(async (name) => {
      const value: unknown = JSON.parse(
        await readFile(join(root, 'data', 'agents', 'gateway', name + '.json'), 'utf8'),
      );
      return [name, value] as const;
    }),
  );
  return compileGateway({ version: 1, ...Object.fromEntries(fields) }, agents);
}
