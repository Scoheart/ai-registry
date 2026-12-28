import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { BlockList, isIP } from 'node:net';

import type { CatalogOverlayMap } from './compile.ts';
import { LOCAL_HOST_PATTERN } from './shared/constants.ts';

const nonPublic = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  nonPublic.addSubnet(network, bits);
}

const inferencePaths = {
  'openai-compatible':
    '/(?:chat/completions|completions|responses|embeddings|images/generations|audio/(?:speech|transcriptions|translations)|rerank|videos)',
  'openai-responses': '/responses',
  anthropic: '/messages',
  gemini: '/models/[^\\s"\'<>]+:(?:generateContent|streamGenerateContent|embedContent|predict)',
  'gemini-interactions': '/interactions',
  'bedrock-converse': '/model/[^\\s"\'<>]+/converse(?:-stream)?',
} as const;

type InferenceProtocol = keyof typeof inferencePaths;

function evidenceUrl(value: unknown, allowFragment = false): URL | null {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    (!allowFragment && url.hash) ||
    !url.hostname.includes('.') ||
    isIP(url.hostname) ||
    LOCAL_HOST_PATTERN.test(url.hostname)
  ) {
    return null;
  }
  url.hash = '';
  return url;
}

async function readPublicEvidence(url: URL, signal?: AbortSignal): Promise<string | null> {
  let address: { address: string; family: number };
  try {
    address = await lookup(url.hostname, { family: 4 });
  } catch {
    return null;
  }
  if (nonPublic.check(address.address, 'ipv4')) return null;
  return new Promise((resolve) => {
    const request = get(
      url,
      {
        agent: false,
        signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(9000)]),
        headers: { Accept: 'text/html, application/json, */*;q=0.1', 'User-Agent': 'AIRegistryEvidence/1.0' },
        lookup(_host, options, callback) {
          if (options.all) callback(null, [address]);
          else callback(null, address.address, 4);
        },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          resolve(null);
          return;
        }
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > 2_000_000) request.destroy();
        });
        response.on('aborted', () => resolve(null));
        response.on('error', () => resolve(null));
        response.on('end', () => resolve(body));
      },
    );
    request.on('error', () => resolve(null));
  });
}

function providerHost(url: URL): string {
  // Treat the usual API and documentation subdomains as one provider. Avoid treating a whole public suffix as a provider.
  return url.hostname.replace(
    /^(?:(?:www|api|docs|inference|llm|developer|developers|platform)\.(?=[^.]+\.[^.]+))+/,
    '',
  );
}

function exactModelList(body: string | null, models: string[]): boolean {
  if (!body) return false;
  try {
    const result = JSON.parse(body) as { object?: unknown; data?: { object?: unknown; id?: unknown }[] };
    if (!Array.isArray(result?.data)) return false;
    const ids = new Set(
      result.data.filter((entry) => result.object === 'list' || entry?.object === 'model').map((entry) => entry?.id),
    );
    return models.every((id) => ids.has(id));
  } catch {
    return false;
  }
}

const identifier = '[A-Za-z0-9._:/-]';
const includesExact = (text: string, literal: string): boolean =>
  new RegExp('(?:^|[^' + identifier.slice(1, -1) + '])' + RegExp.escape(literal) + '(?!' + identifier + ')').test(text);

function documentationText(body: string): string {
  return body
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<\/(?:p|div|li|td|tr|h[1-6])>|<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(?:quot|#34);/g, '"')
    .replace(/&(?:apos|#39|#x27);/gi, "'");
}

function isInferenceProtocol(value: string): value is InferenceProtocol {
  return Object.hasOwn(inferencePaths, value);
}

export async function verifyModelEvidence(
  { sources, patch }: { sources: string[]; patch: CatalogOverlayMap[string] },
  {
    read = readPublicEvidence,
    signal,
  }: { read?: (url: URL, signal?: AbortSignal) => Promise<string | null>; signal?: AbortSignal } = {},
): Promise<string[] | null> {
  const models = Object.keys(patch.models ?? {});
  const api = patch.api === undefined ? undefined : evidenceUrl(patch.api);
  const explicitList = patch.models_url === undefined ? undefined : evidenceUrl(patch.models_url);
  const connections = patch.connections?.length
    ? patch.connections
    : [{ protocol: 'openai-compatible' as const, base_url: typeof patch.api === 'string' ? patch.api : null }];
  const routes = connections.map((connection) => ({
    protocol: connection.protocol,
    url: evidenceUrl(connection.base_url),
  }));
  const documents = sources.map((value) => evidenceUrl(value, true));
  if (
    !models.length ||
    api === null ||
    explicitList === null ||
    documents.some((url) => !url) ||
    routes.some(
      ({ protocol, url }) =>
        !isInferenceProtocol(protocol) || !url || /(?:openapi|swagger|schema)\.(?:json|ya?ml)\/?$/i.test(url.pathname),
    )
  ) {
    return null;
  }
  const validRoutes = routes as { protocol: InferenceProtocol; url: URL }[];
  const validDocuments = documents as URL[];
  const baseAddress = (url: URL) => url.href.replace(/\/+$/, '');
  if (api && !validRoutes.some((route) => baseAddress(route.url) === baseAddress(api))) return null;
  if (
    explicitList &&
    (/\/(?:docs?|documentation)\//i.test(explicitList.pathname) ||
      !validRoutes.some(({ url }) => url.origin === explicitList.origin) ||
      !/\/models\/?$/.test(explicitList.pathname))
  ) {
    return null;
  }

  const verified = await Promise.all(
    validRoutes.map(async ({ protocol, url }) => {
      const base = baseAddress(url);
      const publicList = explicitList?.origin === url.origin ? explicitList : new URL(base + '/models');
      if (protocol === 'openai-compatible' && exactModelList(await read(publicList, signal), models)) {
        return [publicList.href];
      }
      const relevant = validDocuments.filter((source) => providerHost(source) === providerHost(url));
      const endpoint = new RegExp(RegExp.escape(base) + inferencePaths[protocol] + '(?!' + identifier + ')');
      const pages = (
        await Promise.all(
          relevant.map(async (source) => {
            const raw = await read(source, signal);
            return raw ? { source, text: documentationText(raw) } : null;
          }),
        )
      ).filter((page): page is { source: URL; text: string } => page !== null);
      const inference = pages.find(({ text }) => endpoint.test(text));
      if (!inference) return null;
      const modelPages = models.map((id) => pages.find(({ text }) => includesExact(text, id)));
      if (modelPages.some((page) => !page)) return null;
      return [inference.source.href, ...modelPages.map((page) => page!.source.href)];
    }),
  );
  if (verified.some((item) => !item)) return null;
  return [...new Set([...(verified as string[][]).flat(), ...sources])].slice(0, 8);
}
