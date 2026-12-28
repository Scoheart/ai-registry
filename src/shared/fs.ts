import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises';

export async function statIfPresent(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function requireFileOrMissing(
  path: string,
  unsafeMessage = 'Unsafe file path.',
): Promise<Stats | undefined> {
  const stat = await statIfPresent(path);
  if (stat && !stat.isFile()) throw new Error(unsafeMessage);
  return stat;
}

export async function requireRegularFile(
  path: string,
  missingMessage = 'Missing file.',
  unsafeMessage = 'Unsafe file path.',
): Promise<Stats> {
  const stat = await requireFileOrMissing(path, unsafeMessage);
  if (!stat) throw new Error(missingMessage);
  return stat;
}

export async function requireRegularDirectory(path: string, unsafeMessage = 'Unsafe directory path.'): Promise<Stats> {
  const stat = await statIfPresent(path);
  if (!stat || !stat.isDirectory()) throw new Error(unsafeMessage);
  return stat;
}

export async function readRegularFile(
  path: string,
  missingMessage = 'Missing file.',
  unsafeMessage = 'Unsafe file path.',
): Promise<Buffer> {
  await requireRegularFile(path, missingMessage, unsafeMessage);
  return readFile(path);
}

// Publish through an exclusively created file in the same directory. Existing
// temporary names and destination symlinks are never followed.
export async function writeAtomicFile(destination: string, content: string | Uint8Array): Promise<void> {
  const temporary = destination + '.tmp-' + randomUUID();
  const handle = await open(temporary, 'wx');
  try {
    try {
      await handle.writeFile(content);
    } finally {
      await handle.close();
    }
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function writeChangedFile(path: string, content: string | Uint8Array): Promise<boolean> {
  const bytes =
    typeof content === 'string'
      ? Buffer.from(content, 'utf8')
      : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  const stat = await statIfPresent(path);
  if (stat?.isFile() && stat.size === bytes.length) {
    const existing = await readFile(path);
    if (existing.equals(bytes)) return false;
  }
  await writeAtomicFile(path, bytes);
  return true;
}

export async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = Array.from<R>({ length: items.length });
  let nextIndex = 0;
  let failed = false;
  let firstError: unknown;

  async function worker() {
    while (!failed) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await fn(items[index], index);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
        return;
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, worker));
  if (failed) throw firstError;
  return results;
}
