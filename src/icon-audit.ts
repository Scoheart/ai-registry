import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { readModelSnapshot } from './model-shards.ts';
import { compareAscii, ICON_FILE_PATTERN, sha256 } from './shared/constants.ts';
import { mapConcurrent, statIfPresent } from './shared/fs.ts';
import { publicPageUrl } from './shared/url.ts';

type Issue =
  | 'invalid_reference'
  | 'source_missing'
  | 'published_missing'
  | 'manifest_missing'
  | 'source_digest_mismatch'
  | 'published_digest_mismatch';
type Finding = {
  id: string;
  name: string;
  model_count: number;
  entry: string | null;
  icon: string | null;
  issues: Issue[];
};
type FormatRisk = { format: string; risks: string[] };
type RiskFinding = { id: string; name: string; model_count: number; icon: string } & FormatRisk;

const IO_CONCURRENCY = 64;

// Historical assets may have a different extension or active SVG features.
// These are review hints, independent of the integrity checks and runtime.
function formatRisk(bytes: Buffer, filename: string): FormatRisk | null {
  const text = bytes.toString('utf8');
  const format = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? 'png'
    : bytes.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))
      ? 'ico'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
        ? 'webp'
        : bytes[0] === 0xff && bytes[1] === 0xd8
          ? 'jpg'
          : /<svg(?:\s|>)/i.test(text.slice(0, 4096))
            ? 'svg'
            : 'unknown';
  const risks: string[] = [];
  if (!filename.toLowerCase().endsWith('.' + format)) risks.push('extension_mismatch');
  if (format === 'unknown') risks.push('unknown_format');
  if (format === 'svg') {
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) risks.push('svg_document_declaration');
    if (/<(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed)(?:\s|>)/i.test(text)) {
      risks.push('svg_active_element');
    }
    if (/\s(?:[\w.-]+:)?on[a-z]+\s*=/i.test(text) || /javascript\s*:/i.test(text)) risks.push('svg_event_or_script');
    if (
      /\b(?:[\w.-]+:)?(?:href|src)\s*=\s*["'](?!#)[^"']+/i.test(text) ||
      /(?:url\(\s*["']?(?!#)|@import\s)/i.test(text)
    ) {
      risks.push('svg_external_reference');
    }
  }
  return risks.length ? { format, risks } : null;
}

async function readOptionalFile(path: string): Promise<Buffer | null> {
  const stat = await statIfPresent(path);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('Unsafe icon audit file: ' + path);
  return readFile(path);
}

function parseManifest(bytes: Buffer | null): Map<string, string> {
  const entries = new Map<string, string>();
  if (!bytes) return entries;
  for (const line of bytes.toString('utf8').split('\n')) {
    if (!line) continue;
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match || !ICON_FILE_PATTERN.test(match[2]) || entries.has(match[2])) {
      throw new Error('Invalid icon checksum manifest.');
    }
    entries.set(match[2], match[1]);
  }
  return entries;
}

// Read the verified application snapshot and compare the referenced source and published bytes.
// This audit never downloads or writes files.
export async function auditIcons(modelsDir: string, sourceDir: string) {
  const [catalog, manifestBytes] = await Promise.all([
    readModelSnapshot(modelsDir),
    readOptionalFile(join(modelsDir, 'icons.sha256')),
  ]);
  if (!catalog) throw new Error('Missing model snapshot.');
  const checksums = parseManifest(manifestBytes);

  const uniqueIcons = [
    ...new Set(
      Object.values(catalog)
        .map((provider) => provider.icon || null)
        .filter((icon): icon is string => icon !== null && ICON_FILE_PATTERN.test(icon)),
    ),
  ];

  const iconChecks = new Map<string, { issues: Issue[]; risk: FormatRisk | null }>();
  const checked = await mapConcurrent(uniqueIcons, IO_CONCURRENCY, async (icon) => {
    const issues: Issue[] = [];
    const [source, published] = await Promise.all([
      readOptionalFile(join(sourceDir, icon)),
      readOptionalFile(join(modelsDir, 'icons', icon)),
    ]);
    const expected = checksums.get(icon);
    if (!source) issues.push('source_missing');
    if (!published) issues.push('published_missing');
    if (!expected) issues.push('manifest_missing');
    if (source && expected && sha256(source) !== expected) issues.push('source_digest_mismatch');
    if (published && expected && sha256(published) !== expected) issues.push('published_digest_mismatch');
    return { icon, issues, risk: source || published ? formatRisk((source ?? published)!, icon) : null };
  });
  for (const item of checked) {
    iconChecks.set(item.icon, { issues: item.issues, risk: item.risk });
  }

  const findings: Finding[] = [];
  const formatFindings: RiskFinding[] = [];
  let referenced = 0;
  let valid = 0;
  for (const [id, provider] of Object.entries(catalog)) {
    const icon = provider.icon || null;
    const modelCount = Object.keys(provider.models).length;
    if (!icon || !ICON_FILE_PATTERN.test(icon)) {
      findings.push({
        id,
        name: provider.name,
        model_count: modelCount,
        entry: publicPageUrl(provider.doc) ?? publicPageUrl(provider.api_key_url) ?? publicPageUrl(provider.models_url),
        icon,
        issues: icon ? ['invalid_reference'] : [],
      });
      continue;
    }
    referenced++;
    const { issues, risk } = iconChecks.get(icon)!;
    if (risk) formatFindings.push({ id, name: provider.name, model_count: modelCount, icon, ...risk });
    if (issues.length) {
      findings.push({
        id,
        name: provider.name,
        model_count: modelCount,
        entry: publicPageUrl(provider.doc) ?? publicPageUrl(provider.api_key_url) ?? publicPageUrl(provider.models_url),
        icon,
        issues,
      });
    } else {
      valid++;
    }
  }

  findings.sort((a, b) => b.model_count - a.model_count || compareAscii(a.id, b.id));
  formatFindings.sort((a, b) => b.model_count - a.model_count || compareAscii(a.id, b.id));
  return {
    version: 1,
    stats: {
      providers: Object.keys(catalog).length,
      referenced,
      valid,
      without_icon: findings.filter((f) => !f.icon).length,
      broken: findings.filter((f) => f.issues.length > 0).length,
      format_risks: formatFindings.length,
    },
    findings,
    format_findings: formatFindings,
  };
}
