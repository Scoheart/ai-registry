import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compileMcpCatalog } from '../src/mcp-catalog.ts';

export async function writeSnapshot(destination: string, json: string) {
  const sha = createHash('sha256').update(json).digest('hex');
  const checksum = destination + '.sha256';
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination + '.tmp', json);
  await writeFile(checksum + '.tmp', sha + '\n');
  await rename(destination + '.tmp', destination);
  await rename(checksum + '.tmp', checksum);
  return sha;
}

export async function writeMcpSnapshots(root: string) {
  const input = JSON.parse(await readFile(join(root, 'mcps', 'servers.json'), 'utf8'));
  const { presets, registry } = compileMcpCatalog(input);
  const destination = join(root, 'dist', 'mcps');
  await Promise.all([
    writeSnapshot(join(destination, 'mcp-presets.json'), JSON.stringify(presets, null, 2) + '\n'),
    writeSnapshot(join(destination, 'registry.json'), JSON.stringify(registry, null, 2) + '\n'),
  ]);
  console.log(`Built ${presets.length} MCP presets and ${registry.length} Arca templates.`);
}
