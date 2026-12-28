import { isIP } from 'node:net';

import { LOCAL_HOST_PATTERN } from './constants.ts';

const SECRET_PARAMETER_PATTERN =
  /^(?:api[-_]?key|key|token|(?:access|refresh)[-_]?token|client[-_]?secret|secret|password|authorization|signature|sig|x-amz-[\w-]+)$/i;

export function hasCredentialQuery(url: URL, page = false): boolean {
  const navigation = page && ['bailian.console.aliyun.com', 'bailian.console.alibabacloud.com'].includes(url.hostname);
  return [...url.searchParams].some(
    ([key, value]) => SECRET_PARAMETER_PATTERN.test(key) && !(navigation && key === 'apiKey' && value === '1'),
  );
}

export function isDocumentationUrl(url: URL): boolean {
  return (
    /(?:openapi|swagger|schema)\.(?:json|ya?ml)\/?$/i.test(url.pathname) ||
    /\/(?:docs?|documentation)\/(?:.*\/)?models\/?$/i.test(url.pathname)
  );
}

export function parsedUrl(value: string): URL {
  if (value.length > 2048 || /[\s\x00-\x1f\\]/u.test(value)) throw new Error('Invalid URL.');
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@') || authority.includes('%')) throw new Error('Invalid URL.');
  const url = new URL(value);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) && authority.split(':')[0] !== url.hostname) {
    throw new Error('Invalid IPv4 address.');
  }
  return url;
}

export function normalizedUrl(value: string): string {
  const url = parsedUrl(value);
  if (/[?#]/.test(value)) throw new Error('Invalid upstream URL.');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function originOf(value: string): string {
  return parsedUrl(value).origin;
}

export function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || /[\s\\<>{}]|%3[ce]|%7[bd]/iu.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
  if (
    !url.hostname.includes('.') ||
    isIP(url.hostname.replace(/^\[|\]$/g, '')) ||
    LOCAL_HOST_PATTERN.test(url.hostname)
  ) {
    return null;
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function publicPageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\x00-\x1f\\]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || hasCredentialQuery(url, true)) {
    return null;
  }
  if (
    !url.hostname.includes('.') ||
    isIP(url.hostname.replace(/^\[|\]$/g, '')) ||
    LOCAL_HOST_PATTERN.test(url.hostname)
  ) {
    return null;
  }
  return url.href;
}

export function isPublicEndpoint(raw: unknown): boolean {
  // Templates are public metadata, never concrete routes in the application.
  if (typeof raw !== 'string' || /[?#\\\s]/.test(raw)) return false;
  const rendered = raw
    .replace(/^\$\{[A-Z0-9_]+\}(?=\/|$)/, 'https://placeholder.example.org')
    .replace(/^https:\/\/\$\{[A-Z0-9_]+\}(?=\/|$)/, 'https://placeholder.example.org')
    .replace(/\$?\{[A-Za-z0-9_-]+\}/g, 'placeholder');
  return !/[{}]/.test(rendered) && publicPageUrl(rendered) !== null;
}
