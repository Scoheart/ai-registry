import { fileURLToPath } from 'node:url';
import { writeMcpSnapshots } from './snapshots.ts';

await writeMcpSnapshots(fileURLToPath(new URL('../', import.meta.url)));
