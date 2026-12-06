import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileMcpCatalog } from '../src/mcp-catalog.ts';

const remote = {
  id: 'example',
  name: 'Example MCP',
  description: 'Shared description',
  source: 'arca',
  transport: 'streamable-http',
  url: 'https://mcp.example.com/mcp',
  auth: 'bearer',
  docs_url: 'https://docs.example.com/mcp',
};
const recipe = {
  name: 'example',
  tags: ['example'],
  config: {
    http: {
      type: 'http',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' },
    },
  },
};

test('projects stable directory metadata and optional Arca templates from the shared source', () => {
  const other = { ...remote, id: 'only-gateway' };
  const { presets, registry } = compileMcpCatalog([{ ...remote, arca: recipe }, other]);
  assert.deepEqual(presets, [remote, other]);
  assert.deepEqual(registry, [{ ...recipe, description: remote.description, source_url: remote.docs_url }]);
});

test('rejects duplicate IDs, private endpoints, and literal credential fields', () => {
  assert.throws(() => compileMcpCatalog([remote, remote]), /Duplicate MCP ID/u);
  for (const url of ['http://mcp.example.com/mcp', 'https://127.0.0.1/mcp', 'https://private.internal/mcp',
    'https://user:secret@mcp.example.com/mcp', 'https://mcp.example.com/mcp?token=literal-test']) {
    assert.throws(() => compileMcpCatalog([{ ...remote, url }]), /public HTTPS/u);
  }
  const http = { ...recipe.config.http, headers: { Authorization: 'Bearer literal-test' } };
  assert.throws(() => compileMcpCatalog([{ ...remote, arca: { ...recipe, config: { http } } }]), /placeholders/u);
  const stdio = { command: 'example', env: { API_KEY: 'literal-test' } };
  const arca = { ...recipe, config: { stdio } };
  assert.throws(() => compileMcpCatalog([{ ...remote, transport: 'stdio', arca }]), /placeholders/u);
});

test('published MCP snapshots match the source and their checksums', () => {
  const source = JSON.parse(readFileSync(new URL('../mcps/servers.json', import.meta.url), 'utf8'));
  const { presets, registry } = compileMcpCatalog(source);
  for (const [filename, data] of [['mcp-presets.json', presets], ['registry.json', registry]] as const) {
    const bytes = readFileSync(new URL(`../dist/mcps/${filename}`, import.meta.url));
    const checksum = readFileSync(new URL(`../dist/mcps/${filename}.sha256`, import.meta.url), 'utf8').trim();
    assert.deepEqual(JSON.parse(bytes.toString('utf8')), data);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), checksum);
  }
});
