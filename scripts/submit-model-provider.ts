import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareModelSubmission } from '../src/model-submission.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const filename = 'overlay-providers.json';
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
if (git('status', '--porcelain').trim()) throw new Error('Use a clean AI Registry worktree for a submission.');

const original = readFileSync(resolve(root, filename), 'utf8');
const { id, overlay, sources } = prepareModelSubmission(original, JSON.parse(readFileSync(0, 'utf8')));
if (overlay === original) {
  console.log(JSON.stringify({ status: 'unchanged', provider_id: id }));
} else {
  writeFileSync(resolve(root, filename), overlay);
  execFileSync(process.execPath, ['scripts/lint-models.ts'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  git('diff', '--check', '--', filename);
  git('add', '--', filename);
  git('commit', '-m', `feat(catalog): update ${id}`, '-m', `Official source evidence:\n${sources.join('\n')}`, '--', filename);
  console.log(JSON.stringify({ status: 'committed', provider_id: id, commit: git('rev-parse', 'HEAD').trim() }));
}
