import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const providersDir = join(root, 'data', 'models', 'providers');
export const iconsDir = join(root, 'data', 'models', 'icons');
