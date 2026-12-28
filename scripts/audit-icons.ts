import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { auditIcons } from '../src/icon-audit.ts';
import { iconsDir, root } from './paths.ts';

const { values } = parseArgs({ options: { json: { type: 'boolean', default: false } } });
const report = await auditIcons(join(root, 'dist', 'models'), iconsDir);
if (values.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('Provider icons:', report.stats);
  for (const item of report.findings) {
    console.log(
      [
        item.model_count,
        item.id,
        item.name,
        item.icon ?? 'no icon',
        item.issues.join(', ') || 'unreferenced',
        item.entry ?? 'no public entry',
      ].join('\t'),
    );
  }
  for (const item of report.format_findings) {
    console.log(['format risk', item.id, item.icon, item.format, item.risks.join(', ')].join('\t'));
  }
}
if (report.stats.broken) process.exitCode = 1;
