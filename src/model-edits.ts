import { isDeepStrictEqual } from 'node:util';

import { isTable, type Table } from './model-inheritance.ts';
import { formatSource, parseSource } from './model-source.ts';

// An automation sees the application projection. Only apply its delta to the
// actual authored document. A write must never erase V2-only metadata (MIME
// types, reasoning controls, service tiers, cost multipliers or SDK settings).
function applyDelta(actual: Table, before: Table, after: Table, file: string): Table {
  const result = { ...actual };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const previous = before[key];
    const next = after[key];
    const value = actual[key];
    if (isDeepStrictEqual(previous, next)) continue;
    if (isTable(value) && (isTable(previous) || previous === undefined) && (isTable(next) || next === undefined)) {
      const updated = applyDelta(value, previous ?? {}, next ?? {}, file);
      if (Object.keys(updated).length || next !== undefined) result[key] = updated;
      else delete result[key];
    } else {
      if (!isDeepStrictEqual(value, previous) && !isDeepStrictEqual(value, next)) {
        throw new Error('Review the authored field ' + key + ' in ' + file + ' before replacing it.');
      }
      if (next === undefined) delete result[key];
      else result[key] = next;
    }
  }
  return result;
}

export function planModelEdits(
  before: Map<string, string>,
  after: Map<string, string>,
  read: (file: string) => string | undefined,
) {
  const changes = new Map<string, { original?: string; replacement?: string }>();
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(file);
    const next = after.get(file);
    if (previous === next) continue;
    const original = read(file);
    const kind = file === 'provider.toml' ? 'provider' : file.startsWith('models/') ? 'model' : 'extension';
    const parse = (text?: string) => (text === undefined ? {} : parseSource(text, file, kind));
    const fields = applyDelta(parse(original), parse(previous), parse(next), file);
    // Only sidecars can disappear, e.g. a partial price becomes a complete V2 price.
    let replacement = kind === 'extension' && !Object.keys(fields).length ? undefined : formatSource(fields, kind);
    if (original === replacement) continue;
    if (original && original !== previous && original.includes('#')) {
      // Keep leading evidence comments. An inline comment may belong to a
      // specific field, so do not detach it when reserializing the document.
      const preamble = original.match(/^(?:[ \t]*(?:#[^\n]*)?\r?\n)*/)?.[0] ?? '';
      if (original.slice(preamble.length).includes('#') || replacement === undefined) {
        throw new Error('Review annotated TOML directly: ' + file);
      }
      replacement = preamble + replacement;
    }
    changes.set(file, { original, replacement });
  }
  return changes;
}
