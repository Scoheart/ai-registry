import { DateString } from './models-dev/schema.ts';
import type { LabMetadataV2, LabModelV2 } from './models-dev/schema-v2.ts';
import { validCanonicalModelId } from './model-inheritance.ts';

type Definition = Pick<LabModelV2, 'id' | 'name' | 'release_date'>;
type Model = { id: string; name: string; aliases?: string[] };
type Release = { date: string; lab: string; models: Model[] };

// Use code-unit order for reproducible snapshots across hosts and locales.
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function buildTimeline(
  labs: Record<string, LabMetadataV2>,
  definitions: Record<string, Definition>,
  aliases: Record<string, string>,
) {
  const byTarget = new Map<string, string[]>();
  for (const alias of Object.keys(aliases).sort()) {
    const target = aliases[alias];
    if (typeof target !== 'string' || !Object.hasOwn(definitions, alias) || !Object.hasOwn(definitions, target) ||
        Object.hasOwn(aliases, target) || alias.split('/')[0] !== target.split('/')[0] ||
        definitions[alias].release_date !== definitions[target].release_date) {
      throw new Error('Invalid timeline alias: ' + alias);
    }
    const ids = byTarget.get(target) ?? [];
    ids.push(alias);
    byTarget.set(target, ids);
  }

  const groups = new Map<string, Release>();
  const names = new Map<string, { name: string }>();
  for (const id of Object.keys(definitions).sort()) {
    const { id: key, name, release_date: date } = definitions[id];
    if (id !== key || !validCanonicalModelId(id) || !DateString.safeParse(date).success || !name.trim()) {
      throw new Error('Invalid timeline model: ' + id);
    }
    if (Object.hasOwn(aliases, id)) continue;
    const lab = id.split('/')[0];
    names.set(lab, { name: labs[lab]?.name ?? lab });
    const group = date + '/' + lab;
    const release = groups.get(group) ?? { date, lab, models: [] };
    const ids = byTarget.get(id);
    release.models.push(ids ? { id, name, aliases: ids } : { id, name });
    groups.set(group, release);
  }
  // A month without a day follows that month's dated groups. Never invent a day.
  const releases = [...groups.values()].sort((a, b) => compare(b.date, a.date) || compare(a.lab, b.lab));
  return { version: 1, labs: Object.fromEntries(names), releases };
}
