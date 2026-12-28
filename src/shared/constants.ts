import { createHash } from 'node:crypto';

export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
export const ICON_FILE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,119}\.(?:png|svg|webp|ico)$/i;
export const SECRET_PATTERN = /\b(?:sk-|gsk_|opsa_|ops_|ghp_|github_pat_)[A-Za-z0-9_-]{20,}/i;
export const LOCAL_HOST_PATTERN = /(^|\.)(localhost|local|lan|internal|home|invalid|test|onion|ts\.net)\.?$/i;
export const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isReservedKey(key: string): boolean {
  return RESERVED_KEYS.has(key);
}

export function isValidProviderId(id: string): boolean {
  return id.length <= 250 && PROVIDER_ID_PATTERN.test(id) && !RESERVED_KEYS.has(id);
}

export function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}
