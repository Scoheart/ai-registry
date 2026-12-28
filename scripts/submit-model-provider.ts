import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { planModelEdits } from '../src/model-edits.ts';
import { verifyModelEvidence } from '../src/model-evidence.ts';
import { providerSources, readModelSources } from '../src/model-source.ts';
import { prepareModelSubmission } from '../src/model-submission.ts';
import { providersDir, root } from './paths.ts';

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
if (git('status', '--porcelain').trim()) throw new Error('Use a clean AI Registry worktree for a submission.');

const head = git('rev-parse', 'HEAD');
const catalog = readModelSources(providersDir);
const original = catalog.overlay;
const input = JSON.parse(readFileSync(0, 'utf8'));
const { id, overlay, links, sources } = prepareModelSubmission(original, input, catalog);
const evidence = process.argv.includes('--verify-evidence') ? await verifyModelEvidence(input) : sources;
if (!evidence) {
  console.log(JSON.stringify({ status: 'official_model_evidence_unverified', provider_id: id }));
  process.exit(0);
}
if (git('rev-parse', 'HEAD') !== head || git('status', '--porcelain').trim()) {
  throw new Error('Registry changed during verification. Reapply the submission to the current catalog.');
}
if (isDeepStrictEqual(overlay[id], original[id])) {
  console.log(JSON.stringify({ status: 'unchanged', provider_id: id }));
} else {
  const before = original[id] ? providerSources(original[id], catalog.links[id], catalog.bases) : new Map();
  const after = providerSources(overlay[id], links, catalog.bases);
  const pathFor = (name: string) => join(providersDir, id, name);
  const read = (name: string) => (existsSync(pathFor(name)) ? readFileSync(pathFor(name), 'utf8') : undefined);
  const edits = planModelEdits(before, after, read);
  if (!edits.size) throw new Error('Submission has no representable changes.');
  const paths: string[] = [];
  const applied: string[] = [];
  try {
    for (const [name, { original, replacement }] of edits) {
      const file = pathFor(name);
      if (read(name) !== original) throw new Error('Concurrent model edit detected.');
      mkdirSync(dirname(file), { recursive: true });
      if (replacement === undefined) unlinkSync(file);
      else writeFileSync(file, replacement, { flag: original === undefined ? 'wx' : 'w' });
      applied.push(name);
      paths.push(relative(root, file));
    }
    const updated = readModelSources(providersDir);
    if (!isDeepStrictEqual(updated.overlay, overlay) || !isDeepStrictEqual(updated.links[id], links)) {
      throw new Error('Submission round trip changed the intended catalog or model identity.');
    }
    execFileSync(process.execPath, ['scripts/lint-models.ts'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
    if (git('rev-parse', 'HEAD') !== head) throw new Error('Registry changed during validation.');
  } catch (error) {
    for (const name of applied) {
      const { original, replacement } = edits.get(name)!;
      if (read(name) !== replacement) continue;
      if (original === undefined) unlinkSync(pathFor(name));
      else writeFileSync(pathFor(name), original);
    }
    throw error;
  }
  git('add', '--', ...paths);
  git('diff', '--cached', '--check', '--', ...paths);
  git(
    'commit',
    '-m',
    `feat(catalog): update ${id}`,
    '-m',
    `Official source evidence:\n${evidence.join('\n')}`,
    '--',
    ...paths,
  );
  console.log(JSON.stringify({ status: 'committed', provider_id: id, commit: git('rev-parse', 'HEAD').trim() }));
}
