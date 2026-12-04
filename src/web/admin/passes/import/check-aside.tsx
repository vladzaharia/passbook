import { Mail } from 'lucide-react';
import type { PassImportDto } from '@/shared/contracts/pass-imports.ts';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { ChoiceGroup, SectionHead } from '../../../ui/index.ts';
import { HOLD_CHOICES } from './api-run.ts';

export interface EmailChoice {
  on: boolean;
  hold: (typeof HOLD_CHOICES)[number]['value'];
}

/** Whether new holders can be emailed at all: the rows with an address, and today's mail limit. */
export function emailable(imp: PassImportDto): boolean {
  return (imp.counts?.emailable ?? 0) > 0 && (imp.emailBudget ?? 0) > 0;
}

/** The send rows: whether new holders are emailed, and when. The wait is the window to undo. */
export function SendRows({
  imp,
  value,
  onChange,
}: {
  imp: PassImportDto;
  value: EmailChoice;
  onChange: (v: EmailChoice) => void;
}) {
  const counts = imp.counts;
  if (!counts) return null;
  const budget = imp.emailBudget ?? 0;
  const can = emailable(imp);
  const on = value.on && can;
  return (
    <SectionHead
      icon={Mail}
      id="import-send"
      title={C.issue.send}
      {...(can
        ? {
            toggle: {
              checked: on,
              label: C.issue.send,
              onChange: (next: boolean) => onChange({ ...value, on: next }),
            },
          }
        : {})}
    >
      {!can ? (
        <p className="text-xs text-fg-muted">
          {counts.emailable === 0 ? C.issue.noEmailable : C.issue.noBudget}
        </p>
      ) : (
        <p className="text-xs text-fg-muted">{C.check.emailLine(counts.emailable, budget)}</p>
      )}
      {on ? (
        <ChoiceGroup
          label={C.issue.sendWhen}
          idPrefix="import-hold"
          value={value.hold}
          onChange={(hold) => onChange({ ...value, hold })}
          sections={[
            {
              options: HOLD_CHOICES.map((h) => ({
                value: h.value,
                label: h.label,
                ...(h.holdMs > 0 ? { line: C.issue.heldLine } : {}),
              })),
            },
          ]}
        />
      ) : null}
    </SectionHead>
  );
}
