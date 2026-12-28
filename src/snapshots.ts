import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { compileMcpCatalog } from './mcp-catalog.ts';
import { readOffers, type Topic } from './offers.ts';
import { sha256 } from './shared/constants.ts';
import { statIfPresent, writeAtomicFile } from './shared/fs.ts';

export { writeAtomicFile };

export async function writeSnapshot(destination: string, json: string): Promise<string> {
  const bytes = Buffer.from(json, 'utf8');
  const sha = sha256(bytes);
  const checksumText = sha + '\n';
  const checksum = destination + '.sha256';
  const checksumBytes = Buffer.from(checksumText, 'utf8');
  await mkdir(dirname(destination), { recursive: true });

  const [destStat, sumStat] = await Promise.all([statIfPresent(destination), statIfPresent(checksum)]);
  const destMatches =
    destStat?.isFile() && destStat.size === bytes.length && (await readFile(destination)).equals(bytes);
  const sumMatches =
    sumStat?.isFile() && sumStat.size === checksumBytes.length && (await readFile(checksum)).equals(checksumBytes);

  if (!destMatches) await writeAtomicFile(destination, bytes);
  if (!sumMatches) await writeAtomicFile(checksum, checksumBytes);
  return sha;
}

export async function writeMcpSnapshots(root: string): Promise<number> {
  const input: unknown = JSON.parse(await readFile(join(root, 'data', 'mcps', 'servers.json'), 'utf8'));
  const registry = compileMcpCatalog(input);
  const destination = join(root, 'dist', 'mcps');
  await writeSnapshot(join(destination, 'servers.json'), JSON.stringify(registry, null, 2) + '\n');
  return registry.metadata.count;
}

export async function writeOfferSnapshots(root: string): Promise<{ topic: Topic; count: number }[]> {
  const catalogs = await readOffers(root);
  await Promise.all(
    catalogs.map(({ topic, items }) =>
      writeSnapshot(join(root, 'dist', topic, 'offers.json'), JSON.stringify(items) + '\n'),
    ),
  );
  return catalogs.map(({ topic, items }) => ({ topic, count: items.length }));
}
