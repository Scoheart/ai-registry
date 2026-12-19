import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readOffers } from '../src/offers.ts';
import { compileMcpCatalog } from '../src/mcp-catalog.ts';

// Publish through an exclusively created file in the same directory. Existing
// temporary names and destination symlinks are never followed.
export async function writeAtomicFile(destination: string, content: string) {
  const temporary = destination + '.tmp-' + randomUUID();
  const handle = await open(temporary, 'wx');
  try {
    try { await handle.writeFile(content); }
    finally { await handle.close(); }
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function writeSnapshot(destination: string, json: string) {
  const sha = createHash('sha256').update(json).digest('hex');
  const checksum = destination + '.sha256';
  await mkdir(dirname(destination), { recursive: true });
  await writeAtomicFile(destination, json);
  await writeAtomicFile(checksum, sha + '\n');
  return sha;
}

export async function writeMcpSnapshots(root: string) {
  const input = JSON.parse(await readFile(join(root, 'data', 'mcps', 'servers.json'), 'utf8'));
  const registry = compileMcpCatalog(input);
  const destination = join(root, 'dist', 'mcps');
  await writeSnapshot(join(destination, 'servers.json'), JSON.stringify(registry, null, 2) + '\n');
  console.log(`Published ${registry.metadata.count} MCP Registry records.`);
}

export async function writeOfferSnapshots(root: string) {
  const catalogs = await readOffers(root);
  for (const { topic, items } of catalogs) {
    await writeSnapshot(join(root, 'dist', topic, 'offers.json'), JSON.stringify(items) + '\n');
    console.log(`Published ${items.length} ${topic} offers.`);
  }
}
