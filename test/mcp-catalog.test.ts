import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { compileMcpCatalog } from '../src/mcp-catalog.ts';

const remote = {
  type: 'streamable-http',
  url: 'https://mcp.example.com/mcp',
};
const entry = {
  server: {
    name: 'com.example/search',
    description: 'Search example documents.',
    version: '1.0.0',
    remotes: [remote],
  },
};

test('publishes one Generic Registry ServerList, including plain server.json records', () => {
  const result = compileMcpCatalog({ servers: [entry] });
  assert.equal(result.metadata.count, 1);
  assert.equal(result.servers[0].server.name, entry.server.name);
  assert.deepEqual(result.servers[0].server.remotes, [remote]);
});

test('rejects invalid server.json entries, duplicates and invalid remote references', () => {
  assert.throws(() => compileMcpCatalog({ servers: [entry, entry] }), /Duplicate MCP server/u);
  for (const change of [{ name: 'without-namespace' }, { version: undefined }, { description: 'x'.repeat(101) }]) {
    assert.throws(() => compileMcpCatalog({ servers: [{ server: { ...entry.server, ...change } }] }), /server\.json/u);
  }
  const gateway = { remote: 1 };
  assert.throws(
    () => compileMcpCatalog({ servers: [{ ...entry, _meta: { 'com.scoheart/catalog': { gateway } } }] }),
    /remote index/u,
  );
});

test('uses Registry names, repository hosting and transport without duplicate Gateway fields', () => {
  const server = { ...entry.server, repository: { url: 'https://github.com/example/search', source: 'github' } };
  const compile = (gateway: object) =>
    compileMcpCatalog({ servers: [{ server, _meta: { 'com.scoheart/catalog': { gateway } } }] });
  const result = compile({ auth: 'oauth' });
  assert.deepEqual(result.servers[0].server, server);
  for (const duplicate of [{ source: 'custom' }, { id: 'example' }, { transport: 'sse' }]) {
    assert.throws(() => compile(duplicate));
  }
  assert.doesNotThrow(() =>
    compileMcpCatalog({
      servers: [
        {
          server: { ...entry.server, remotes: undefined },
          _meta: { 'com.scoheart/catalog': { gateway: { transport: 'embedded' } } },
        },
      ],
    }),
  );
});

test('Arca selects a declared remote and cannot duplicate endpoint definitions', () => {
  const compile = (recipe: object) =>
    compileMcpCatalog({
      servers: [
        {
          ...entry,
          _meta: { 'com.scoheart/catalog': { arca: { tags: [], ...recipe } } },
        },
      ],
    });
  assert.doesNotThrow(() => compile({ remote: 0 }));
  assert.throws(() => compile({ remote: 1 }), /remote index/u);
  assert.throws(() => compile({ http: { type: 'http', url: remote.url } }));
});

test('public catalog accepts declared templates and rejects private endpoints and literal credentials', () => {
  const compileRemote = (url: string, options = {}) =>
    compileMcpCatalog({ servers: [{ server: { ...entry.server, remotes: [{ ...remote, url, ...options }] } }] });
  for (const url of [
    'http://mcp.example.com/mcp',
    'https://127.0.0.1/mcp',
    'https://private.internal/mcp',
    'https://user:secret@mcp.example.com/mcp',
    'https://mcp.example.com/mcp?token=literal-test',
  ]) {
    assert.throws(() => compileRemote(url), /public HTTPS/u);
  }
  const templated = 'https://mcp.example.com/mcp?token={TOKEN}';
  assert.throws(() => compileRemote(templated), /declared/u);
  assert.doesNotThrow(() => compileRemote(templated, { variables: { TOKEN: { isSecret: true } } }));
  assert.throws(
    () => compileRemote(remote.url, { headers: [{ name: 'Authorization', value: 'Bearer literal-test' }] }),
    /placeholders/u,
  );
  const pkg = {
    registryType: 'npm',
    identifier: 'example',
    transport: { type: 'stdio' },
    environmentVariables: [{ name: 'API_KEY', value: 'literal-test' }],
  };
  assert.throws(
    () => compileMcpCatalog({ servers: [{ server: { ...entry.server, packages: [pkg] } }] }),
    /placeholders/u,
  );
});

test('the published shared registry matches the maintenance source and checksum', () => {
  const input = JSON.parse(readFileSync(new URL('../data/mcps/servers.json', import.meta.url), 'utf8'));
  const bytes = readFileSync(new URL('../dist/mcps/servers.json', import.meta.url));
  const checksum = readFileSync(new URL('../dist/mcps/servers.json.sha256', import.meta.url), 'utf8').trim();
  const data = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(data, compileMcpCatalog(input));
  assert.equal(data.metadata.count, data.servers.length);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), checksum);
});
