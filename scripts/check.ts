import { spawn } from 'node:child_process';
import { join } from 'node:path';

import { root } from './paths.ts';

type CheckResult = {
  name: string;
  code: number;
  ms: number;
  output: string;
};

const bin = (name: string) => join(root, 'node_modules', '.bin', name);

const checks: { name: string; command: string; args: string[] }[] = [
  { name: 'typecheck', command: bin('tsc'), args: ['--noEmit'] },
  { name: 'lint:code', command: bin('oxlint'), args: ['--type-aware', '--deny-warnings'] },
  { name: 'format:check', command: bin('oxfmt'), args: ['--check'] },
  { name: 'lint:data', command: process.execPath, args: [join(root, 'scripts', 'lint-models.ts')] },
];

function runCheck(check: (typeof checks)[number]): Promise<CheckResult> {
  return new Promise((resolve) => {
    const start = performance.now();
    const chunks: string[] = [];
    const child = spawn(check.command, check.args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => chunks.push(chunk));
    child.stderr.on('data', (chunk: string) => chunks.push(chunk));
    child.on('error', (error) => {
      resolve({
        name: check.name,
        code: 1,
        ms: Math.round(performance.now() - start),
        output: error.message,
      });
    });
    child.on('close', (code) => {
      resolve({
        name: check.name,
        code: code ?? 1,
        ms: Math.round(performance.now() - start),
        output: chunks.join(''),
      });
    });
  });
}

const started = performance.now();
const results = await Promise.all(checks.map(runCheck));
let failed = 0;

for (const result of results) {
  const status = result.code === 0 ? 'PASS' : 'FAIL';
  if (result.code !== 0) failed++;
  console.log(`[${status}] ${result.name} (${result.ms} ms)`);
  if (result.code !== 0 || result.name === 'lint:data') {
    const text = result.output.trim();
    if (text) console.log(text);
  }
}

const totalMs = Math.round(performance.now() - started);
console.log(`Checks: ${results.length - failed}/${results.length} passed in ${totalMs} ms.`);
if (failed > 0) process.exit(1);
