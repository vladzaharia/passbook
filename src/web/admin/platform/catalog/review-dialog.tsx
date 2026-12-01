import { Undo2 } from 'lucide-react';
import { Button, CheckboxField, Dialog, DialogContent, IconButton } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { cellId, type ReviewItem, type Violation } from './draft-edits.ts';
import type { MatrixPlan } from './matrix-model.ts';

export type ReviewPhase =
  | { kind: 'review' }
  | { kind: 'saving' }
  | { kind: 'conflict' }
  | { kind: 'invalid'; problems: readonly string[] }
  | { kind: 'published'; version: number; lost: number }
  | { kind: 'result'; violations: readonly Violation[]; unplaced: readonly Violation[] };

export interface ReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  phase: ReviewPhase;
  items: readonly ReviewItem[];
  plans: readonly MatrixPlan[];
  /** Cells (by `cellId`) whose changed stored value the user keeps their edit over. */
  confirmed: ReadonlySet<string>;
  onConfirm: (plan: string, key: string, keep: boolean) => void;
  onUndo: (plan: string, key: string) => void;
  onSave: () => void;
  onReload: () => void;
}

const word = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

function Violations({ list }: { list: readonly Violation[] }) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {list.map((v) => (
        <li
          key={`${v.rule}:${v.message}`}
          className={v.severity === 'error' ? 'text-danger' : 'text-warning'}
        >
          {v.message}
        </li>
      ))}
    </ul>
  );
}

function ResultBody({ phase }: { phase: Extract<ReviewPhase, { kind: 'result' }> }) {
  const errors = phase.violations.filter((v) => v.severity === 'error').length;
  const warnings = phase.violations.length - errors;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-strong" role="status">
        Saved.{errors ? ` ${word(errors, 'error')} to fix.` : ''}
        {warnings ? ` ${word(warnings, 'warning')}.` : ''}
      </p>
      <Violations list={phase.unplaced} />
    </div>
  );
}

/** The review step: every unsaved change by plan; Save applies them, then the draft is validated. */
export function ReviewDialog(p: ReviewDialogProps) {
  const { phase } = p;
  const byPlan = p.plans
    .map((pl) => ({ pl, items: p.items.filter((i) => i.plan === pl.id) }))
    .filter((g) => g.items.length > 0);
  const saving = phase.kind === 'saving';
  const title =
    phase.kind === 'result'
      ? 'Draft saved'
      : phase.kind === 'published'
        ? 'Version published'
        : 'Review changes';
  const unconfirmed = p.items.some((i) => i.changed && !p.confirmed.has(cellId(i.plan, i.key)));
  return (
    <Dialog open={p.open} onOpenChange={(o) => (saving ? undefined : p.onOpenChange(o))}>
      <DialogContent
        title={title}
        footer={
          phase.kind === 'result' ? (
            <Button onClick={() => p.onOpenChange(false)}>Done</Button>
          ) : phase.kind === 'published' ? (
            <Button onClick={() => p.onOpenChange(false)}>Close</Button>
          ) : phase.kind === 'conflict' ? (
            <>
              <Button variant="outline" onClick={() => p.onOpenChange(false)}>
                Back
              </Button>
              <Button onClick={p.onReload}>Reload</Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={saving} onClick={() => p.onOpenChange(false)}>
                Back
              </Button>
              <Button
                loading={saving}
                disabled={p.items.length === 0 || unconfirmed}
                onClick={p.onSave}
              >
                Save draft
              </Button>
            </>
          )
        }
      >
        {phase.kind === 'result' ? (
          <ResultBody phase={phase} />
        ) : (
          <div className="flex flex-col gap-4">
            {phase.kind === 'conflict' ? (
              <p role="alert" className="text-sm text-danger">
                The draft changed since you opened it. Reload to continue.
              </p>
            ) : null}
            {phase.kind === 'invalid' ? (
              <ul role="alert" className="flex flex-col gap-1 text-sm text-danger">
                {phase.problems.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
            {phase.kind === 'published' ? (
              <p role="alert" className="text-sm text-danger">
                Version {phase.version} was published. {word(phase.lost, 'change')}{' '}
                {phase.lost === 1 ? 'was' : 'were'} not saved.
              </p>
            ) : null}
            <p className="text-sm text-fg-strong">{word(p.items.length, 'change')}</p>
            {byPlan.map(({ pl, items }) => (
              <section key={pl.id} aria-label={pl.name} className="flex flex-col gap-1">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-fg-strong">
                  <PlanIcon id={pl.iconId} className="size-5" />
                  {pl.name}
                </h3>
                <ul className="flex flex-col">
                  {items.map((i) => (
                    <li
                      key={i.key}
                      className="flex min-h-11 flex-wrap items-center gap-x-2 border-b border-border text-sm"
                    >
                      <span className="min-w-0 flex-1 truncate text-fg">{i.label}</span>
                      <span className="text-fg-subtle line-through">{i.from}</span>
                      <span aria-hidden className="text-fg-subtle">
                        &rarr;
                      </span>
                      <span className="font-medium text-fg-strong">{i.to}</span>
                      {phase.kind === 'published' ? null : (
                        <IconButton
                          label={`Undo ${i.label}, ${pl.name}`}
                          icon={<Undo2 aria-hidden />}
                          size="sm"
                          disabled={saving}
                          onClick={() => p.onUndo(i.plan, i.key)}
                        />
                      )}
                      {i.changed ? (
                        <div className="flex basis-full flex-col gap-1 pb-2">
                          <p className="text-xs text-warning">{i.changed}</p>
                          <CheckboxField
                            label={`Keep mine, ${i.label}, ${pl.name}`}
                            checked={p.confirmed.has(cellId(i.plan, i.key))}
                            onCheckedChange={(on) => p.onConfirm(i.plan, i.key, on === true)}
                          />
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
