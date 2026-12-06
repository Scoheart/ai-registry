import { z } from 'zod';
import { publicPageUrl } from './public-catalog.ts';

const variable = /^(?:(?:Bearer|Basic) )?\$\{[A-Z][A-Z0-9_]*\}$/u;
const isPublicUrl = (value: string) => publicPageUrl(value) !== null;
const publicLink = z.string().refine(value => isPublicUrl(value) && !new URL(value).search,
  'Expected a public HTTPS URL without credentials or query parameters');
const templateEndpoint = z.string().refine(value => {
  if (/^https:\/\/your_(?:[a-z0-9]+_)*host(?:_url)?\/[a-z0-9/_-]+$/iu.test(value)) return true;
  if (!isPublicUrl(value)) return false;
  return [...new URL(value).searchParams].every(([key, parameter]) =>
    variable.test(parameter) || (['profile', 'tools'].includes(key) && /^[a-z0-9_,.-]+$/iu.test(parameter)));
}, 'Expected a public HTTPS endpoint with public options or credential placeholders');
const headerValue = z.record(z.string(), z.string()).refine(headers =>
  Object.entries(headers).every(([name, value]) =>
    (name.toLowerCase() === 'api-version' && /^[0-9.-]+$/u.test(value)) || variable.test(value)),
  'Use placeholders for authentication headers');
const environment = z.record(z.string(), z.string()).refine(env =>
  Object.entries(env).every(([name, value]) =>
    !/(?:password|token|secret|credentials?|private_key|api_key|access_key)/iu.test(name)
    || value === '' || variable.test(value)),
  'Use placeholders for credential environment variables');

const arcaRecipe = z.strictObject({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  repo: publicLink.optional(),
  source_url: publicLink.nullable().optional(),
  tags: z.array(z.string()),
  config: z.union([
    z.strictObject({
      http: z.strictObject({
        type: z.enum(['http', 'sse']),
        url: templateEndpoint,
        headers: headerValue.optional(),
      }),
    }),
    z.strictObject({
      stdio: z.strictObject({
        command: z.string().min(1),
        args: z.array(z.string()).optional(),
        env: environment.optional(),
      }),
    }),
  ]),
});
const transport = z.enum(['streamable-http', 'sse', 'stdio', 'embedded']);
const record = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  name: z.string().min(1).max(120),
  description: z.string(),
  source: z.enum(['arca', 'official']),
  transport,
  url: publicLink.optional(),
  auth: z.enum(['none', 'bearer', 'oauth', 'custom', 'unknown']).optional(),
  docs_url: publicLink.optional(),
  arca: arcaRecipe.optional(),
});

export function compileMcpCatalog(input: unknown) {
  const entries = z.array(record).min(1).parse(input);
  const ids = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error(`Duplicate MCP ID: ${entry.id}`);
    ids.add(entry.id);

    const config = entry.arca?.config;
    if (!config) continue;
    const recipeTransport = 'stdio' in config ? 'stdio' : config.http.type === 'sse' ? 'sse' : 'streamable-http';
    if (recipeTransport !== entry.transport) throw new Error(`MCP recipe transport differs for ${entry.id}`);
  }

  const presets = entries.map(({ arca: _recipe, ...preset }) => preset);
  presets.sort((a, b) => a.source.localeCompare(b.source, 'en') || (a.id < b.id ? -1 : Number(a.id > b.id)));
  const registry = entries.flatMap(({ arca, ...preset }) => {
    if (!arca) return [];
    const sourceUrl = arca.source_url === undefined ? preset.docs_url : arca.source_url;
    return [{
      name: arca.name ?? preset.name,
      description: arca.description ?? preset.description,
      ...(arca.repo ? { repo: arca.repo } : {}),
      ...(sourceUrl ? { source_url: sourceUrl } : {}),
      tags: arca.tags,
      config: arca.config,
    }];
  });
  return { presets, registry };
}
