import type { BlueprintGroup } from '@/passkit/types.ts';
import type { TemplateSummaryDto } from '@/shared/contracts/templates.ts';

type Summary = TemplateSummaryDto;

/** The jobs a blueprint does, in the order the gallery shows them. */
export const GROUPS: readonly { id: BlueprintGroup | 'more'; label: string }[] = [
  { id: 'get-in', label: 'Get people in' },
  { id: 'save-spend', label: 'Save and spend' },
  { id: 'membership-id', label: 'Membership and ID' },
  { id: 'prove-collect', label: 'Prove and collect' },
  { id: 'more', label: 'More' },
];

/** Order inside the groups; a blueprint not listed follows, by name. */
/** The one place variant order comes from: a family's members show in this order. */
export const ORDER = [
  'event-ticket',
  'multi-day-pass',
  'boarding-pass',
  'access-card',
  'monthly-pass',
  'day-pass',
  'guest-pass',
  'visitor-pass',
  'staff-badge',
  'timed-ticket',
  'transit-ticket',
  'booking',
  'hotel-stay',
  'stamp-card',
  'store-card',
  'coupon',
  'pack',
  'generic',
  'id-card',
  'credential',
  'poster-generic',
  'pickup',
  'permit',
];
const slugOf = (b: Summary) => b.id.replace(/^.*starter-/, '');
const rank = (b: Summary) => {
  const i = ORDER.indexOf(slugOf(b));
  return i < 0 ? ORDER.length : i;
};

/** One tile: a blueprint, or a family of them (Access, Events, Travel) with its variants. */
export interface Entry {
  id: string;
  /** Tile title: the family's label, or the blueprint's name. */
  title: string;
  group: BlueprintGroup | 'more';
  variants: { label: string; blueprint: Summary }[];
}

const groupOf = (b: Summary): Entry['group'] =>
  GROUPS.some((g) => g.id === b.group) ? (b.group as Entry['group']) : 'more';

/** Blueprints that name the same `family.id` share one tile, at the place of the first, in order. */
export function entriesOf(items: readonly Summary[]): Entry[] {
  const sorted = [...items].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const families = new Map<string, Entry>();
  return sorted.flatMap((b): Entry[] => {
    const family = b.family;
    if (!family)
      return [
        { id: b.id, title: b.name, group: groupOf(b), variants: [{ label: b.name, blueprint: b }] },
      ];
    const label = b.variant ?? b.name;
    const known = families.get(family.id);
    if (known) {
      known.variants.push({ label, blueprint: b });
      return [];
    }
    const entry: Entry = {
      id: b.id,
      title: family.label,
      group: groupOf(b),
      variants: [{ label, blueprint: b }],
    };
    families.set(family.id, entry);
    return [entry];
  });
}

/** Every word of the query must be found in a name, line, alias or group of some variant. */
export function matches(entry: Entry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const label = GROUPS.find((g) => g.id === entry.group)?.label ?? '';
  const hay = entry.variants
    .flatMap(({ blueprint: b }) => [b.name, b.description ?? '', ...b.aliases])
    .concat(label, entry.title)
    .join(' ')
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The first variant that alone holds every word of the query; undefined for no query or no such variant. */
export function matchIndex(entry: Entry, query: string): number | undefined {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 || entry.variants.length < 2) return undefined;
  const i = entry.variants.findIndex((v) => {
    const b = v.blueprint;
    const hay = [v.label, b.name, b.description ?? '', ...b.aliases].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  return i < 0 ? undefined : i;
}

export function groupEntries(entries: readonly Entry[]) {
  return GROUPS.map((g) => ({ ...g, entries: entries.filter((e) => e.group === g.id) })).filter(
    (g) => g.entries.length > 0,
  );
}
