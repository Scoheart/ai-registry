import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { auditIcons } from '../src/icon-audit.ts';
import { writeModelShards } from '../src/model-shards.ts';

test('audits verified V2 references, missing icons and digests in model-count order', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'icon-audit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const models = join(root, 'models'),
    source = join(root, 'source');
  await writeModelShards(models, {
    missing: { name: 'Missing', doc: 'https://example.com/docs', models: { a: { name: 'A' }, b: { name: 'B' } } },
    good: { name: 'Good', icon: 'good.png', models: {} },
    broken: { name: 'Broken', icon: 'broken.png', doc: 'https://localhost/private', models: { a: { name: 'A' } } },
  });
  await mkdir(source);
  await mkdir(join(models, 'icons'));
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const hash = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(source, 'good.png'), bytes);
  await writeFile(join(models, 'icons', 'good.png'), bytes);
  await writeFile(join(source, 'broken.png'), Buffer.from('wrong bytes'));
  await writeFile(join(models, 'icons.sha256'), hash + '  good.png\n' + hash + '  broken.png\n');
  const result = await auditIcons(models, source);
  assert.deepEqual(result.stats, {
    providers: 3,
    referenced: 2,
    valid: 1,
    without_icon: 1,
    broken: 1,
    format_risks: 1,
  });
  assert.deepEqual(
    result.findings.map((f) => f.id),
    ['missing', 'broken'],
  );
  assert.equal(result.findings[0].entry, 'https://example.com/docs');
  assert.equal(result.findings[1].entry, null);
  assert.deepEqual(result.findings[1].issues, ['published_missing', 'source_digest_mismatch']);
  await writeFile(join(models, 'packs', '0.jsonl'), 'corrupt');
  await assert.rejects(auditIcons(models, source), /pack/);
});

test('rejects duplicate or malformed checksum manifest entries', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'icon-manifest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const models = join(root, 'models');
  await writeModelShards(models, { alpha: { name: 'Alpha', models: {} } });
  await writeFile(join(models, 'icons.sha256'), 'bad  alpha.png\n');
  await assert.rejects(auditIcons(models, root), /manifest/);
});

test('reports historical format and active SVG risks without changing integrity status', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'icon-format-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const models = join(root, 'models'),
    source = join(root, 'source');
  await writeModelShards(models, { alpha: { name: 'Alpha', icon: 'alpha.png', models: {} } });
  await mkdir(source);
  await mkdir(join(models, 'icons'));
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" onload="run()"><script>run()</script><image href="https://example.com/x"/></svg>',
  );
  const hash = createHash('sha256').update(svg).digest('hex');
  await writeFile(join(source, 'alpha.png'), svg);
  await writeFile(join(models, 'icons', 'alpha.png'), svg);
  await writeFile(join(models, 'icons.sha256'), hash + '  alpha.png\n');
  const report = await auditIcons(models, source);
  assert.equal(report.stats.broken, 0);
  assert.equal(report.stats.format_risks, 1);
  assert.deepEqual(report.format_findings[0].risks, [
    'extension_mismatch',
    'svg_active_element',
    'svg_event_or_script',
    'svg_external_reference',
  ]);
});
