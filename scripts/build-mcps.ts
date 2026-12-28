import { writeMcpSnapshots } from '../src/snapshots.ts';
import { root } from './paths.ts';

const count = await writeMcpSnapshots(root);
console.log(`Published ${count} MCP Registry records.`);
