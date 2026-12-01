import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { formatCell } from './cell-format.ts';
import type { MatrixPlan } from './matrix-model.ts';
import type { CatalogDiff } from './publish-queries.ts';

type Change = CatalogDiff['changes'][number];

const show = (path: string, v: unknown): string => {
  if (v === null || v === undefined) return 'none';
  const key = path.split('.')[2] as EntitlementKey | undefined;
  if (path.startsWith('planValues.') && key && key in ENTITLEMENT_LABEL)
    return formatCell(key, v as never);
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};

const labelOf = (path: string): string => {
  const parts = path.split('.');
  const key = parts[2] as EntitlementKey | undefined;
  if (parts[0] === 'planValues' && key && key in ENTITLEMENT_LABEL) return ENTITLEMENT_LABEL[key];
  return parts.slice(parts[0] === 'plans' || parts[0] === 'planValues' ? 2 : 0).join(' ');
};

const planOf = (path: string): string | undefined => {
  const [head, id] = path.split('.');
  return head === 'plans' || head === 'planValues' ? id : undefined;
};

/** Changed cells under their plan; what is not about one plan goes last. */
export function PublishChanges({
  changes,
  plans,
}: {
  changes: readonly Change[];
  plans: readonly MatrixPlan[];
}) {
  const groups = [
    ...plans.map((pl) => ({ id: pl.id, name: pl.name, icon: pl.iconId })),
    { id: '', name: 'Other', icon: null },
  ]
    .map((g) => ({
      ...g,
      items: changes.filter((c) => (planOf(c.path) ?? '') === g.id),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <div className="flex max-h-72 flex-col gap-3 overflow-y-auto">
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
