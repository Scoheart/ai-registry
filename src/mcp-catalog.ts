import Ajv from 'ajv';
import { z } from 'zod';
import serverSchema from './mcp-server.schema.json' with { type: 'json' };
import { publicPageUrl } from './public-catalog.ts';

const ajv = new Ajv({ strict: false });
ajv.addFormat('uri', (value: string) => URL.canParse(value));
const validateServer = ajv.compile(serverSchema);

const namespace = 'com.scoheart/catalog';
const variable = /^(?:(?:Bearer|Basic) )?\$?\{[a-zA-Z_][a-zA-Z0-9_]*\}$/u;
const secretName = /password|token|secret|credentials?|private_key|api_key|access_key/iu;
const publicLink = z.string().refine(value => publicPageUrl(value) !== null && !new URL(value).search,
  'Expected a public HTTPS URL without credentials or query parameters');
const index = z.int().nonnegative();
const transport = z.enum(['streamable-http', 'sse', 'stdio', 'embedded']);
const extension = z.strictObject({
  description: z.string().optional(),
  gateway: z.strictObject({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u).max(64),
    source: z.enum(['arca', 'official']),
    transport,
    auth: z.enum(['none', 'bearer', 'oauth', 'custom', 'unknown']).optional(),
    remote: index.optional(),
  }).optional(),
  arca: z.strictObject({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    tags: z.array(z.string()),
    repo: publicLink.optional(),
    sourceUrl: publicLink.nullable().optional(),
    remote: index.optional(),
    package: index.optional(),
    latest: z.literal(true).optional(),
    http: z.strictObject({
      type: z.enum(['http', 'sse']),
      url: z.string(),
      headers: z.record(z.string(), z.string()).optional(),
    }).optional(),
    stdio: z.strictObject({
      command: z.string().min(1),
      args: z.array(z.string()).optional(),
      env: z.record(z.string(), z.string()).optional(),
    }).optional(),
  }).optional(),
});
const registryList = z.strictObject({
  servers: z.array(z.strictObject({
    server: z.record(z.string(), z.unknown()),
    _meta: z.record(z.string(), z.unknown()).optional(),
  })).min(1),
  metadata: z.strictObject({ count: z.int().nonnegative() }).optional(),
});

type Input = { value?: string; default?: string; isSecret?: boolean; variables?: Record<string, Input> };
type NamedInput = Input & { name: string };
type Remote = { url: string; type: 'streamable-http' | 'sse'; headers?: NamedInput[]; variables?: Record<string, Input> };
type Package = {
  registryType: string;
  identifier: string;
  registryBaseUrl?: string;
  transport: Remote | { type: 'stdio' };
  environmentVariables?: NamedInput[];
  runtimeArguments?: Input[];
  packageArguments?: Input[];
};

function validateEndpoint(url: string, variables?: Record<string, Input>) {
  const placeholders = url.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/gu);
  for (const [, name] of placeholders) {
    if (!variables || !Object.hasOwn(variables, name)) throw new Error('URL variables must be declared.');
  }
  const expanded = url.replace(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/gu, 'mcp-template.example.com');
  if (/[{}]/u.test(expanded) || !publicPageUrl(expanded)) {
    throw new Error('Expected a public HTTPS MCP endpoint.');
  }
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  for (const [key, value] of new URLSearchParams(query)) {
    const match = /^\{([a-zA-Z_][a-zA-Z0-9_]*)\}$/u.exec(value);
    if (match && variables && Object.hasOwn(variables, match[1])) continue;
    if (!['profile', 'tools'].includes(key) || !/^[a-z0-9_,.-]+$/iu.test(value)) {
      throw new Error('Expected a public HTTPS MCP endpoint with public options or declared placeholders.');
    }
  }
  for (const input of Object.values(variables ?? {})) validateInput(input);
}

function validateInput(input: Input, secret = input.isSecret === true, acceptable = variable) {
  if (secret && [input.value, input.default].some(value => value && !acceptable.test(value))) {
    throw new Error('Use placeholders for credential inputs.');
  }
  for (const nested of Object.values(input.variables ?? {})) validateInput(nested);
}

function validateHeader({ name, ...input }: NamedInput) {
  if (name.toLowerCase() === 'api-version') return validateInput(input, true, /^[0-9.-]+$/u);
  validateInput(input, true);
}

function validateLegacyHttp(url: string) {
  // The compatibility metadata preserves the original placeholder spellings.
  const sample = url
    .replace(/^(https:\/\/)(?:YOUR_[A-Z0-9_]+|\{your-metabase\.example\.com\})(?=[/.])/u, '$1template.example.com')
    .replaceAll(/\/YOUR_[A-Z0-9_]+(?=\/|$)/gu, '/template');
  validateEndpoint(sample);
}

export function compileMcpCatalog(input: unknown) {
  const { servers } = registryList.parse(input);
  const names = new Set<string>();
  const gatewayIds = new Set<string>();
  for (const { server, _meta } of servers) {
    if (!validateServer(server)) {
      throw new Error(`Invalid MCP server.json for ${server.name ?? '(unnamed)'}: ${ajv.errorsText(validateServer.errors)}`);
    }
    const name = server.name as string;
    if (names.has(name)) throw new Error(`Duplicate MCP server: ${name}`);
    names.add(name);

    const { websiteUrl, repository, icons, remotes, packages } = server as {
      websiteUrl?: string;
      repository?: { url: string };
      icons?: { src: string }[];
      remotes?: Remote[];
      packages?: Package[];
    };
    if (websiteUrl) publicLink.parse(websiteUrl);
    if (repository) publicLink.parse(repository.url);
    for (const icon of icons ?? []) publicLink.parse(icon.src);
    for (const remote of remotes ?? []) {
      validateEndpoint(remote.url, remote.variables);
      for (const header of remote.headers ?? []) validateHeader(header);
    }
    for (const pkg of packages ?? []) {
      if (pkg.registryBaseUrl) publicLink.parse(pkg.registryBaseUrl);
      if (pkg.registryType === 'mcpb' || pkg.identifier.includes('://')) publicLink.parse(pkg.identifier);
      if (pkg.transport.type !== 'stdio') {
        // Local package transports can reference package inputs in their URL.
        for (const header of pkg.transport.headers ?? []) validateHeader(header);
      }
      for (const item of pkg.environmentVariables ?? []) validateInput(item, item.isSecret || secretName.test(item.name));
      for (const arg of [...(pkg.runtimeArguments ?? []), ...(pkg.packageArguments ?? [])]) validateInput(arg);
    }

    if (!_meta || !Object.hasOwn(_meta, namespace)) continue;
    const { gateway, arca } = extension.parse(_meta[namespace]);
    if (gateway) {
      if (gatewayIds.has(gateway.id)) throw new Error(`Duplicate MCP Gateway ID: ${gateway.id}`);
      gatewayIds.add(gateway.id);
      if (gateway.remote !== undefined) {
        const remote = remotes?.[gateway.remote];
        if (!remote || remote.type !== gateway.transport) throw new Error(`Invalid Gateway remote index for ${name}`);
        publicLink.parse(remote.url);
      }
    }
    if (!arca) continue;
    const pathCount = [arca.remote, arca.package, arca.http, arca.stdio].filter(value => value !== undefined).length;
    if (pathCount !== 1) throw new Error(`Expected one Arca install method for ${name}`);
    if (arca.remote !== undefined && !remotes?.[arca.remote]) throw new Error(`Invalid Arca remote index for ${name}`);
    if (arca.package !== undefined && packages?.[arca.package]?.transport.type !== 'stdio') {
      throw new Error(`Invalid Arca package index for ${name}`);
    }
    if (arca.latest && arca.package === undefined) throw new Error(`Expected a package for the Arca latest tag: ${name}`);
    if (arca.http) {
      validateLegacyHttp(arca.http.url);
      for (const [name, value] of Object.entries(arca.http.headers ?? {})) validateHeader({ name, value });
    }
    for (const [name, value] of Object.entries(arca.stdio?.env ?? {})) validateInput({ value }, secretName.test(name));
  }
  return { servers, metadata: { count: servers.length } };
}
