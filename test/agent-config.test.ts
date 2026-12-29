import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { root } from '../scripts/paths.ts';
import { compileAgentConfig, readAgentConfig } from '../src/agent-config.ts';
import { sha256 } from '../src/shared/constants.ts';

test('agent snapshot is deterministic and matches the published digest', async () => {
  const data = await readAgentConfig(root);
  assert.equal(data.version, 1);
  assert.ok(data.agents.length >= 102);
  const byId = new Map(data.agents.map((agent) => [agent.id, agent]));
  assert.equal(byId.get('grok-build')?.capabilities.startup_agents?.global_dir, '~/.grok/agents');
  assert.deepEqual(byId.get('pi')?.capabilities.models?.paths, [
    '~/.pi/agent/models.json',
    '~/.pi/agent/settings.json',
  ]);
  assert.equal(byId.get('codex-ide')?.capabilities.plugins?.host, 'codex');
  assert.equal(byId.get('codex-desktop')?.capabilities.plugins?.host, 'codex');
  assert.equal(byId.get('claude-desktop')?.capabilities.plugins, undefined);
  assert.deepEqual(compileAgentConfig({ ...data, agents: [...data.agents].reverse() }), data);
  const path = join(root, 'dist/agents/configurations.json');
  const bytes = await readFile(path);
  assert.deepEqual(JSON.parse(bytes.toString()), data);
  assert.equal(sha256(bytes), (await readFile(path + '.sha256', 'utf8')).trim());
});
test('reject duplicate ownership, private data, unapproved paths and ambiguous schemas', async () => {
  const data = await readAgentConfig(root);
  const agent = data.agents[0];
  for (const extra of [
    { token: 'private' },
    { docs: 'https://localhost/api' },
    { docs: 'https://example.com/x?token=private' },
    { note: 'home /Users/demo/path' },
    { capabilities: { ...agent.capabilities, models: { paths: ['~/../secret'] } } },
    { capabilities: { ...agent.capabilities, plugins: { host: 'custom' } } },
  ]) {
    assert.throws(() => compileAgentConfig({ ...data, agents: [{ ...agent, ...extra }, ...data.agents.slice(1)] }));
  }
  assert.throws(() => compileAgentConfig({ ...data, version: 2 }));
  assert.throws(() => compileAgentConfig({ ...data, agents: [agent, ...data.agents] }));
  assert.throws(() => compileAgentConfig({ ...data, instructions: [...data.instructions, data.instructions[0]] }));
  assert.throws(() =>
    compileAgentConfig({ ...data, instructions: [{ ...data.instructions[0], agent_ids: ['missing-agent'] }] }),
  );
});
