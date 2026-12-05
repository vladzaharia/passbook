import { type EntitlementKey, entitlementDef } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { featureLabel, isOptionKey } from '@/shared/entitlement-options.ts';
import { changedOptions, rawChange } from '@/shared/entitlement-options-display.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { formatCell } from './cell-format.ts';
import type { MatrixPlan } from './matrix-model.ts';
import type { CatalogDiff } from './publish-queries.ts';

type Change = CatalogDiff['changes'][number];

const keyOf = (path: string): EntitlementKey | undefined => {
  const parts = path.split('.');
  const key = parts.slice(2).join('.');
  return parts[0] === 'planValues' && key in ENTITLEMENT_LABEL
    ? (key as EntitlementKey)
    : undefined;
};

const show = (path: string, v: unknown): string => {
  const key = keyOf(path);
  if (key && v === null && entitlementDef(key).kind === 'limit') return formatCell(key, null);
  if (v === null || v === undefined) return 'none';
  if (key) return formatCell(key, v as never);
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};

const labelOf = (path: string): string => {
  const key = keyOf(path);
  if (key) return featureLabel(key);
  const parts = path.split('.');
  return parts.slice(parts[0] === 'plans' || parts[0] === 'planValues' ? 2 : 0).join(' ');
};

const planOf = (path: string): string | undefined => {
  const [head, id] = path.split('.');
  return head === 'plans' || head === 'planValues' ? id : undefined;
};

interface Line {
  id: string;
  label: string;
  before: string;
  after: string;
}

/** A cell as the lines it shows: one per changed option for a split feature, else one with the whole value. */
export function linesOf(c: Change): Line[] {
  const key = keyOf(c.path);
  const options = key ? changedOptions(key, c.before as never, c.after as never) : [];
  if (options.length > 0)
    return options.map((o) => ({
      id: `${c.path}#${o.line.id}`,
      label: o.line.label,
      before: o.from,
      after: o.to,
    }));
  // No line moved: the raw entries both sides, nothing when the values mean the same.
  const raw =
    key && isOptionKey(key) ? rawChange(key, c.before as never, c.after as never) : undefined;
  if (key && isOptionKey(key) && !raw) return [];
  return [
    {
      id: c.path,
      label: labelOf(c.path),
      before: raw ? raw.from : show(c.path, c.before),
      after: raw ? raw.to : show(c.path, c.after),
    },
  ];
}

/** What a version takes away from organizations already on a plan, as the publish job sorts it. */
export interface Cuts {
  /** A smaller number: held by a notice. */
  limits: boolean;
  /** A flag turned off or a level lowered: held by a notice. */
  features: boolean;
  /** Keys that go from no limit to a number: no notice, they apply at once. */
  caps: EntitlementKey[];
}

/** Mirrors `reductions` in the billing job: numbers, flags and levels; an unlimited-to-number cut has no notice. */
export function cutsOf(changes: readonly Change[]): Cuts {
  const cuts: Cuts = { limits: false, features: false, caps: [] };
  for (const c of changes) {
    const key = keyOf(c.path);
    if (!key) continue;
    const def = entitlementDef(key);
    const { before, after } = c;
    if (before === undefined || after === undefined) continue;
    if (def.kind === 'limit') {
      if (typeof after !== 'number') continue;
      if (before === null) cuts.caps.push(key);
      else if (typeof before === 'number' && after < before) cuts.limits = true;
    } else if (def.kind === 'flag') {
      if (before === 1 && after === 0) cuts.features = true;
    } else if (def.kind === 'level') {
      if (def.levels.indexOf(String(before)) > def.levels.indexOf(String(after)))
        cuts.features = true;
    }
  }
  return cuts;
}

/** Changes under their plan; what is not about one plan goes last. */
export function groupChanges(changes: readonly Change[], plans: readonly MatrixPlan[]) {
  return [
    ...plans.map((pl) => ({ id: pl.id, name: pl.name, icon: pl.iconId })),
    { id: '', name: 'Other', icon: null },
  ]
    .map((g) => ({
      ...g,
      items: changes.filter((c) => (planOf(c.path) ?? '') === g.id),
    }))
    .filter((g) => g.items.length > 0);
}

/** Changed cells under their plan. */
export function PublishChanges({
  changes,
  plans,
}: {
  changes: readonly Change[];
  plans: readonly MatrixPlan[];
}) {
  const groups = groupChanges(changes, plans);
  return (
    <div className="flex flex-col gap-3 sm:max-h-72 sm:overflow-y-auto">
      {groups.map((g) => (
        <section key={g.id} aria-label={g.name} className="flex flex-col gap-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-fg-strong">
            {g.icon ? <PlanIcon id={g.icon} className="size-5" /> : null}
            {g.name}
          </h3>
          <ul className="flex flex-col">
            {g.items.flatMap(linesOf).map((l) => (
              <li
                key={l.id}
                className="flex min-h-9 flex-wrap items-center gap-x-2 border-b border-border text-sm"
              >
                <span className="min-w-0 flex-1 truncate text-fg">{l.label}</span>
                <span className="text-fg-subtle line-through">{l.before}</span>
                <span aria-hidden className="text-fg-subtle">
                  &rarr;
                </span>
                <span className="font-medium text-fg-strong">{l.after}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
