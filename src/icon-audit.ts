import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readModelSnapshot } from '../scripts/model-shards.ts';
import { publicPageUrl } from './public-catalog.ts';

type Issue = 'invalid_reference' | 'source_missing' | 'published_missing' | 'manifest_missing'
  | 'source_digest_mismatch' | 'published_digest_mismatch';
type Finding = { id: string; name: string; model_count: number; entry: string | null; icon: string | null; issues: Issue[] };
type FormatRisk = { format: string; risks: string[] };
type RiskFinding = { id: string; name: string; model_count: number; icon: string } & FormatRisk;

const iconName = /^[a-z0-9][a-z0-9._-]{0,119}\.(?:png|svg|webp|ico)$/i;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// Historical assets may have a different extension or active SVG features.
// These are review hints, independent of the integrity checks and runtime.
function formatRisk(bytes: Buffer, filename: string): FormatRisk | null {
  const text = bytes.toString('utf8');
  const format = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png'
    : bytes.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])) ? 'ico'
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp'
    : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'jpg'
    : /<svg(?:\s|>)/i.test(text.slice(0, 4096)) ? 'svg' : 'unknown';
  const risks: string[] = [];
  if (!filename.toLowerCase().endsWith('.' + format)) risks.push('extension_mismatch');
  if (format === 'unknown') risks.push('unknown_format');
  if (format === 'svg') {
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) risks.push('svg_document_declaration');
    if (/<(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed)(?:\s|>)/i.test(text)) risks.push('svg_active_element');
    if (/\s(?:[\w.-]+:)?on[a-z]+\s*=/i.test(text) || /javascript\s*:/i.test(text)) risks.push('svg_event_or_script');
    if (/\b(?:[\w.-]+:)?(?:href|src)\s*=\s*["'](?!#)[^"']+/i.test(text) ||
        /(?:url\(\s*["']?(?!#)|@import\s)/i.test(text)) risks.push('svg_external_reference');
  }
  return risks.length ? { format, risks } : null;
}

async function file(path: string): Promise<Buffer | null> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) throw new Error('Unsafe icon audit file: ' + path);
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function manifest(bytes: Buffer | null) {
  const entries = new Map<string, string>();
  if (!bytes) return entries;
  for (const line of bytes.toString('utf8').split('\n')) {
    if (!line) continue;
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match || !iconName.test(match[2]) || entries.has(match[2])) throw new Error('Invalid icon checksum manifest.');
    entries.set(match[2], match[1]);
  }
  return entries;
}

// Read the verified application snapshot and compare the referenced source and published bytes.
// This audit never downloads or writes files.
export async function auditIcons(modelsDir: string, sourceDir: string) {
  const catalog = await readModelSnapshot(modelsDir);
  if (!catalog) throw new Error('Missing model snapshot.');
  const checksums = manifest(await file(join(modelsDir, 'icons.sha256')));
  const findings: Finding[] = [];
  const formatFindings: RiskFinding[] = [];
  const cache = new Map<string, { issues: Issue[]; risk: FormatRisk | null }>();
  let referenced = 0, valid = 0;
  for (const [id, provider] of Object.entries(catalog)) {
    const icon = provider.icon || null;
    if (!icon || !iconName.test(icon)) {
      findings.push({ id, name: provider.name, model_count: Object.keys(provider.models).length,
        entry: publicPageUrl(provider.doc) ?? publicPageUrl(provider.api_key_url) ?? publicPageUrl(provider.models_url),
        icon, issues: icon ? ['invalid_reference'] : [] });
      continue;
    }
    referenced++;
    let check = cache.get(icon);
    if (!check) {
      const issues: Issue[] = [];
      const [source, published] = await Promise.all([file(join(sourceDir, icon)), file(join(modelsDir, 'icons', icon))]);
      const expected = checksums.get(icon);
      if (!source) issues.push('source_missing');
      if (!published) issues.push('published_missing');
      if (!expected) issues.push('manifest_missing');
      if (source && expected && digest(source) !== expected) issues.push('source_digest_mismatch');
      if (published && expected && digest(published) !== expected) issues.push('published_digest_mismatch');
      check = { issues, risk: source || published ? formatRisk((source ?? published)!, icon) : null };
      cache.set(icon, check);
    }
    const { issues, risk } = check;
    if (risk) formatFindings.push({ id, name: provider.name, model_count: Object.keys(provider.models).length, icon, ...risk });
    if (issues.length) {
      findings.push({ id, name: provider.name, model_count: Object.keys(provider.models).length,
        entry: publicPageUrl(provider.doc) ?? publicPageUrl(provider.api_key_url) ?? publicPageUrl(provider.models_url),
        icon, issues });
    } else valid++;
  }
  findings.sort((a, b) => b.model_count - a.model_count || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  formatFindings.sort((a, b) => b.model_count - a.model_count || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { version: 1, stats: { providers: Object.keys(catalog).length, referenced, valid,
    without_icon: findings.filter(f => !f.icon).length, broken: findings.filter(f => f.issues.length > 0).length,
    format_risks: formatFindings.length }, findings, format_findings: formatFindings };
}
