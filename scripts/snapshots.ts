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
  const input = JSON.parse(await readFile(join(root, 'data', 'mcps', 'servers.json'), 'utf8'));
  const registry = compileMcpCatalog(input);
  const destination = join(root, 'dist', 'mcps');
  await writeSnapshot(join(destination, 'servers.json'), JSON.stringify(registry, null, 2) + '\n');
  console.log(`Published ${registry.metadata.count} MCP Registry records.`);
}
