import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../../templates');
const members = readdirSync(ROOT)
  .filter((d) => d.startsWith('starter-'))
  .map((d) => {
    const m = JSON.parse(readFileSync(join(ROOT, d, 'wallet.template.json'), 'utf8')) as {
      display: { family?: { id: string; label: string }; variant?: string };
    };
    return { dir: d, ...m.display };
  })
  .filter((m) => m.family);

describe('blueprint families', () => {
  const byFamily = new Map<string | undefined, typeof members>();
  for (const m of members) byFamily.set(m.family?.id, [...(byFamily.get(m.family?.id) ?? []), m]);

  it('names the three families', () => {
    expect([...byFamily.keys()].sort()).toEqual(['access', 'events', 'travel']);
    expect(byFamily.get('access')).toHaveLength(6);
    expect(byFamily.get('events')).toHaveLength(3);
    expect(byFamily.get('travel')).toHaveLength(2);
  });

  it('gives a family one label, and every member its own variant', () => {
    for (const list of byFamily.values()) {
      expect(new Set(list.map((m) => m.family?.label)).size).toBe(1);
      expect(list.every((m) => m.variant)).toBe(true);
      expect(new Set(list.map((m) => m.variant)).size).toBe(list.length);
    }
  });
});
