import { type EntitlementKey, entitlementDef } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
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
  if (key) return ENTITLEMENT_LABEL[key];
  const parts = path.split('.');
  return parts.slice(parts[0] === 'plans' || parts[0] === 'planValues' ? 2 : 0).join(' ');
};

const planOf = (path: string): string | undefined => {
  const [head, id] = path.split('.');
  return head === 'plans' || head === 'planValues' ? id : undefined;
};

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
            {g.items.map((c) => (
              <li
                key={c.path}
                className="flex min-h-9 flex-wrap items-center gap-x-2 border-b border-border text-sm"
              >
                <span className="min-w-0 flex-1 truncate text-fg">{labelOf(c.path)}</span>
                <span className="text-fg-subtle line-through">{show(c.path, c.before)}</span>
                <span aria-hidden className="text-fg-subtle">
                  &rarr;
                </span>
                <span className="font-medium text-fg-strong">{show(c.path, c.after)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
