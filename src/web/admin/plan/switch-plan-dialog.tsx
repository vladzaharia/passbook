import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { PLAN_SWITCH_COPY as COPY, planSwitchFill as fill } from '@/shared/copy/plan-switch.ts';
import { managedIdAddOn } from '@/web/admin/brands/addon-price.ts';
import { errorMessage, isApiError } from '@/web/lib/errors.ts';
import { formatDayIn } from '@/web/lib/format.ts';
import {
  Button,
  Callout,
  CheckboxField,
  Dialog,
  DialogContent,
  Skeleton,
  StatusPill,
  toast,
} from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { useSwitchPlan, useSwitchPreview } from './switch-api.ts';

export interface SwitchTarget {
  id: string;
  name: string;
}

/** One held ID or brand from the refusal's issues; `ref` is empty for a brand. */
interface Row {
  key: string;
  name: string;
  ref: string;
  kind: string;
}

const rowOf = (i: { path: string; message: string; code?: string | undefined }): Row => {
  const at = i.message.indexOf(': ');
  return {
    key: i.path,
    name: at < 0 ? i.message : i.message.slice(0, at),
    ref: at < 0 ? '' : i.message.slice(at + 2),
    kind: i.code ?? '',
  };
};

/**
 * Switch the plan. A plan that holds fewer Pass Type IDs than the org does is refused with the IDs
 * listed: retire them in Brands, or tick the ones to keep with the add-on.
 */
export function SwitchPlanDialog({
  orgId,
  target,
  onClose,
}: {
  orgId: string;
  target: SwitchTarget | null;
  onClose: () => void;
}) {
  const preview = useSwitchPreview(orgId, target?.id ?? null);
  const apply = useSwitchPlan(orgId);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const close = () => {
    setKept(new Set());
    onClose();
  };
  const err = preview.error;
  const refusal = isApiError(err) && err.code === 'OVER_NEW_LIMIT' ? err : null;
  const idIssues = refusal?.feature === 'identity.managed' ? refusal.issues : [];
  const rows = idIssues
    .filter((i) => i.path.startsWith('identity.managed/') && i.code !== 'brand')
    .map(rowOf);
  const limit = refusal?.limit ?? 0;
  const need = refusal?.need ?? 0;
  const over = Math.max(0, need - limit);
  const addOn = managedIdAddOn(target?.id);
  const tickable = rows.slice(limit);
  const ticked = tickable.filter((r) => kept.has(r.key)).length;
  const keep = ticked === tickable.length ? Math.max(ticked, over) : ticked;
  const fits = refusal ? addOn !== null && ticked > 0 && keep >= over : preview.isSuccess;
  const left = Math.max(0, over - ticked);
  const submit = async () => {
    if (!target) return;
    try {
      const out = await apply.mutateAsync({ plan: target.id, keep: refusal ? keep : 0 });
      toast.success(
        fill(COPY.scheduled, {
          plan: target.name,
          date: formatDayIn(Date.parse(`${out.effectiveOn}T12:00:00Z`), 'UTC'),
        }),
      );
      close();
    } catch (e) {
      toast.error(e, COPY.failed);
    }
  };
  return (
    <Dialog open={target !== null} onOpenChange={(o) => (o ? undefined : close())}>
      <DialogContent
        size="lg"
        title={fill(COPY.title, { plan: target?.name ?? '' })}
        role="alertdialog"
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              {COPY.cancel}
            </Button>
            {refusal ? (
              <Button asChild variant="outline" iconEnd={<ArrowRight aria-hidden />}>
                <Link
                  to="/admin/o/$orgId/brand"
                  params={{ orgId }}
                  search={{ tab: 'brands' }}
                  onClick={close}
                >
                  {COPY.ids.open}
                </Link>
              </Button>
            ) : null}
            <Button disabled={!fits} loading={apply.isPending} onClick={() => void submit()}>
              {COPY.confirm}
            </Button>
          </>
        }
      >
        {preview.isPending && target ? <Skeleton className="h-24 w-full" /> : null}
        {preview.isSuccess ? (
          <p className="flex items-center gap-2 text-sm text-fg">
            {target ? <PlanIcon id={target.id} className="size-5" /> : null}
            {fill(COPY.when, {
              plan: target?.name ?? '',
              date: formatDayIn(Date.parse(`${preview.data.effectiveOn}T12:00:00Z`), 'UTC'),
            })}
          </p>
        ) : null}
        {isApiError(err) && !refusal ? <Callout tone="danger">{errorMessage(err)}</Callout> : null}
        {refusal && rows.length === 0 ? (
          <Callout tone="danger">{errorMessage(refusal)}</Callout>
        ) : null}
        {refusal && rows.length > 0 ? (
          <div className="flex flex-col gap-4">
            <Callout tone="danger">
              {fill(COPY.ids.line, {
                plan: target?.name ?? '',
                limit,
                noun: limit === 1 ? 'ID' : 'IDs',
                need,
              }) +
                (addOn
                  ? fill(COPY.ids.retireKeep, { n: over, price: addOn.price })
                  : fill(COPY.ids.retire, { n: over }))}
            </Callout>
            <section aria-labelledby="switch-ids" className="rounded-lg border border-border">
              <h3
                id="switch-ids"
                className="flex items-center justify-between gap-2 border-b border-border px-4 py-3 text-sm font-semibold text-fg-strong"
              >
                {COPY.ids.title}
                <StatusPill status="danger" tone="danger">
                  {fill(COPY.ids.over, { n: left })}
                </StatusPill>
              </h3>
              <ul className="divide-y divide-border">
                {rows.map((r, n) => {
                  const included = n < limit;
                  return (
                    <li key={r.key} className="flex items-start justify-between gap-3 px-4 py-3">
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg-strong">
                          {r.name}
                          {n === 0 && included ? (
                            <StatusPill status="default" tone="accent">
                              {COPY.ids.default}
                            </StatusPill>
                          ) : null}
                          {!included && !kept.has(r.key) && left === 0 ? (
                            <StatusPill status="retiring" tone="warning">
                              {COPY.ids.retiring}
                            </StatusPill>
                          ) : null}
                        </span>
                        <span className="break-all font-mono text-xs text-fg-muted">{r.ref}</span>
                      </span>
                      {included ? (
                        <StatusPill status="included" tone="neutral">
                          {COPY.ids.included}
                        </StatusPill>
                      ) : addOn ? (
                        <CheckboxField
                          label={fill(COPY.ids.keep, { price: addOn.price })}
                          className="whitespace-nowrap"
                          checked={kept.has(r.key)}
                          onCheckedChange={(v) =>
                            setKept((s) => {
                              const next = new Set(s);
                              if (v === true) next.add(r.key);
                              else next.delete(r.key);
                              return next;
                            })
                          }
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
