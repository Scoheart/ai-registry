import type { CatalogOverlayMap } from './compile.ts';

export function verifyModelEvidence(
  submission: { sources: string[]; patch: CatalogOverlayMap[string] },
  options?: {
    read?: (url: URL, signal?: AbortSignal) => Promise<string | null>;
    signal?: AbortSignal;
  },
): Promise<string[] | null>;
