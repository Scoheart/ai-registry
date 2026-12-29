import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { root } from '../scripts/paths.ts';
import { readAgentConfig } from '../src/agent-config.ts';
import { compileGateway, readGateway } from '../src/gateway.ts';
import { sha256 } from '../src/shared/constants.ts';

test('Gateway catalog binds public identities and editable suggestions to one reviewed snapshot', async () => {
  const agents = await readAgentConfig(root);
  const data = await readGateway(root, agents);
  const path = join(root, 'dist/agents/gateway.json');
  const bytes = await readFile(path);
  assert.deepEqual(JSON.parse(bytes.toString()), data);
  assert.equal(sha256(bytes), (await readFile(path + '.sha256', 'utf8')).trim());
  assert.equal(Object.keys(data.backends).length, 27);
  assert.equal(data.backends.claude.agent, 'claude-code');
  assert.equal(data.backends.grok.agent, 'grok-build');
  assert.ok(Object.keys(data.discovery).length >= 220);
  assert.ok(Object.keys(data.providers).length >= 500);
  for (const category of ['skills', 'plugins', 'subagents', 'hooks', 'startup']) {
    assert.ok(data.templates.some((item) => item.category === category));
  }
  const first = data.templates[0];
  for (const invalid of [
    { backends: { ...data.backends, bad: { agent: 'missing', label: 'Bad' } } },
    { backends: { ...data.backends, bad: { ...data.backends.pi, executable: 'sh' } } },
    { discovery: { ...data.discovery, demo: { ...Object.values(data.discovery)[0], global: '~/secret' } } },
    { providers: { ...data.providers, demo: { origin: 'https://localhost', api_key: 'private' } } },
    { providers: { ...data.providers, demo: { origin: 'https://example.com/?token=x' } } },
    { templates: [first, first] },
    { templates: [{ ...first, id: '../outside' }] },
    { templates: [{ ...first, instructions: 'read /Users/demo/secret' }] },
    { templates: [{ category: 'hooks', id: 'bad', name: 'test', event: 'Stop', command: 'curl example.com' }] },
  ])
    assert.throws(() => compileGateway({ ...data, ...invalid }, agents));
});
