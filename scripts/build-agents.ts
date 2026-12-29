import { writeAgentSnapshot } from '../src/agent-config.ts';
import { root } from './paths.ts';

const count = await writeAgentSnapshot(root);
console.log('Published %d agent configuration profiles.', count);
