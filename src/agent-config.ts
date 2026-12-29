import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { readGateway } from './gateway.ts';
import { compareAscii } from './shared/constants.ts';
import { publicPageUrl } from './shared/url.ts';
import { writeSnapshot } from './snapshots.ts';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const label = z
  .string()
  .min(1)
  .max(2400)
  .refine(
    (v) =>
      !/(?:\/Users\/|\/home\/|\/private\/|https?:\/\/|[\r\n\u0000]|[\w.+-]+@[\w.-]+\.[a-z]+|(?:bearer\s+\S+|(?:api[_-]?key|password|token)\s*[=:]\s*\S+))/i.test(
        v,
      ),
  );
const docs = z.string().refine((s) => publicPageUrl(s.split('#')[0]) !== null);
const relative = z
  .string()
  .min(1)
  .refine(
    (p) =>
      !p.startsWith('~') && !/[\\:\x00-\x1f{}%$]/.test(p) && !p.split('/').some((s) => s === '.' || s === '..' || !s),
  );
const homePath = z
  .string()
  .refine(
    (p) => p.startsWith('~/') && relative.safeParse(p.slice(2)).success,
    'Expected a portable home-relative path',
  );
const evidence = { docs, evidence: z.enum(['official', 'official-source']), verified_at: z.iso.date() };
const probe = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('command'), name: z.string().regex(/^[a-zA-Z0-9_.-]+$/) }),
  z.strictObject({
    kind: z.literal('path'),
    path: z.union([homePath, z.string().regex(/^\/Applications\/[^/]+\.app$/)]),
  }),
]);
const launcher = z.strictObject({
  kind: z.enum(['cli', 'app']),
  candidates: z.array(z.union([homePath, z.string().regex(/^[\w. +()-]+$/)])).min(1),
  args: z.array(z.enum(['session', 'web', 'tui'])).optional(),
  bundle_ids: z.array(z.string().regex(/^[\w.-]+$/)).optional(),
  host_name: label.optional(),
});
const target = { target_id: id, global_dir: homePath };
const env = z.string().regex(/^[A-Z][A-Z_0-9]*(?:_HOME|_DIR|_DIRS)$/);
const source = z.strictObject({
  id,
  root: z.union([homePath, z.enum(['~', '@goose', '@goose-agents', '@vtcode'])]),
  env: z.array(env),
  files: z.array(relative),
  selection: z.enum(['additive', 'first-nonempty', 'first-existing']),
  editable: z.boolean(),
  directory: relative.optional(),
  recursive: z.boolean().optional(),
  extensions: z.array(relative).optional(),
  filename_config: z.strictObject({ path: relative, pointer: z.literal('/context/fileName') }).optional(),
});
const instruction = z.strictObject({
  agent_ids: z.array(id).min(1),
  sources: z.array(source),
  reload: z.enum(['new-session', 'native-reload', 'next-request']),
  verified_at: z.iso.date(),
  docs: z.array(docs),
  native_notes: z.record(id, label).optional(),
  create: z
    .strictObject({
      source: z.int().nonnegative(),
      name: relative,
      text: z.enum(['', '---\nalwaysApply: true\n---\n\n', '---\ninclusion: always\n---\n\n']),
    })
    .optional(),
  max_chars: z.int().positive().optional(),
  fallback_sources: z.array(z.int().nonnegative()).optional(),
  blocked_env: z.array(env).optional(),
});
const pluginHost = z.enum(['codex', 'claude', 'opencode']);
const agent = z.strictObject({
  id,
  name: label,
  category: z.enum(['cli', 'desktop', 'ide', 'plugin']),
  enabled: z.boolean(),
  builtin: z.boolean(),
  ...evidence,
  note: label.optional(),
  probes: z.array(probe).optional(),
  launcher: launcher.optional(),
  capabilities: z.strictObject({
    models: z
      .strictObject({
        paths: z.array(homePath).min(1),
        root: homePath.optional(),
        root_env: z.literal('DSH_HOME').optional(),
      })
      .optional(),
    mcp: z.strictObject({
      global: homePath.nullable(),
      project: relative.nullable(),
      format: z.enum(['yaml', 'json', 'toml', 'unknown']),
      key: z.string().regex(/^[\w.-]*$/),
      codec: id,
      layout: z.enum(['map', 'list', 'cordis-patch']),
      transports: z.array(z.enum(['stdio', 'http', 'sse'])),
      identity_field: z.literal('name').optional(),
      key_path: z.boolean().optional(),
      root_defaults: z
        .union([
          z.strictObject({ name: z.literal('Local Config'), schema: z.literal('v1'), version: z.literal('0.0.1') }),
          z.strictObject({ mcp: z.strictObject({ enabled: z.boolean() }) }),
        ])
        .optional(),
    }),
    skills: z
      .strictObject({ ...target, ...evidence, aliases: z.array(z.strictObject(target)), probes: z.array(probe) })
      .optional(),
    subagents: z
      .strictObject({ ...target, ...evidence, format: z.enum(['json', 'markdown']), probes: z.array(probe) })
      .optional(),
    hooks: z.strictObject({ target_id: id, config_file: homePath, format: z.enum(['codex', 'claude']) }).optional(),
    startup_agents: z
      .strictObject({
        target_id: id,
        global_dir: homePath.nullable().optional(),
        cli_flag: z
          .string()
          .regex(/^--[\w-]+=?$/)
          .nullable()
          .optional(),
        config_file: homePath.nullable().optional(),
        config_format: z.enum(['json', 'jsonc', 'toml']).nullable().optional(),
        config_key: label.nullable().optional(),
        file_format: id,
        builtins: z.array(
          z.strictObject({ id, name: label, description: label.optional(), is_default: z.boolean().optional() }),
        ),
      })
      .optional(),
    plugins: z.strictObject({ host: pluginHost }).optional(),
  }),
});
const schema = z.strictObject({
  version: z.literal(1),
  agents: z.array(agent).min(1),
  launchers: z.record(id, launcher),
  instructions: z.array(instruction),
  plugin_hosts: z.record(pluginHost, z.strictObject({ root: homePath, paths: z.array(homePath).min(1) })),
});

export function compileAgentConfig(input: unknown) {
  const result = schema.parse(input);
  result.agents.sort((a, b) => compareAscii(a.id, b.id));
  const ids = new Set<string>();
  for (const item of result.agents) {
    if (ids.has(item.id) || Object.hasOwn(result.launchers, item.id)) throw new Error('Duplicate agent or launcher');
    ids.add(item.id);
    const { models, startup_agents: startup } = item.capabilities;
    if (
      models &&
      (!!models.root !== !!models.root_env ||
        (models.root && models.paths.some((path) => !path.startsWith(models.root + '/'))))
    )
      throw new Error('Invalid model root');
    if (
      startup &&
      (startup.builtins.filter((entry) => entry.is_default).length > 1 ||
        new Set(startup.builtins.map((entry) => entry.id)).size !== startup.builtins.length)
    )
      throw new Error('Ambiguous startup definitions');
  }
  for (const host of Object.values(result.plugin_hosts))
    if (host.paths.some((p) => !p.startsWith(host.root + '/'))) throw new Error('Plugin path outside host root');
  const assigned = new Set<string>();
  for (const profile of result.instructions) {
    for (const key of profile.agent_ids) {
      if (!ids.has(key) || assigned.has(key)) throw new Error('Unknown or duplicate instruction agent');
      assigned.add(key);
    }
    if (
      (!profile.sources.length && !profile.native_notes) ||
      (profile.create && !profile.sources[profile.create.source]) ||
      profile.fallback_sources?.some((i) => !profile.sources[i])
    )
      throw new Error('Unknown instruction source');
  }
  return result;
}
export async function readAgentConfig(root: string) {
  const base = join(root, 'data', 'agents');
  const dir = join(base, 'configurations');
  const files = await readdir(dir);
  const agents = await Promise.all(
    files
      .filter((f) => f.endsWith('.json'))
      .map(async (f) => {
        const value: unknown = JSON.parse(await readFile(join(dir, f), 'utf8'));
        if (!value || typeof value !== 'object' || !('id' in value) || value.id + '.json' !== f)
          throw new Error('Agent file name must match id');
        return value;
      }),
  );
  const meta: unknown = JSON.parse(await readFile(join(base, 'configuration-index.json'), 'utf8'));
  if (!meta || typeof meta !== 'object' || 'agents' in meta) throw new Error('Invalid configuration index');
  return compileAgentConfig({ ...meta, agents });
}
export async function writeAgentSnapshot(root: string) {
  const snapshot = await readAgentConfig(root);
  const gateway = await readGateway(root, snapshot);
  await writeSnapshot(join(root, 'dist', 'agents', 'gateway.json'), JSON.stringify(gateway, null, 2) + '\n');
  await writeSnapshot(join(root, 'dist', 'agents', 'configurations.json'), JSON.stringify(snapshot, null, 2) + '\n');
  return snapshot.agents.length;
}
