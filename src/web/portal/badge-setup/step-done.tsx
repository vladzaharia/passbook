import { Check, Circle } from 'lucide-react';
import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Buddy } from '../../ui/art/buddy.tsx';
import { Button } from '../../ui/index.ts';
import type { StepId } from './derive.ts';

export interface DoneCheck {
  id: StepId;
  label: string;
  ok: boolean;
}

/** What is set and what is not; each open item has a Fix that goes back to its step. */
export function DoneStep({
  checks,
  onFix,
  complete,
}: {
  checks: DoneCheck[];
  onFix: (id: StepId) => void;
  complete: boolean;
}) {
  return (
    <div className="relative flex flex-col gap-3 pt-10">
      <Buddy size="sm" at="end" scene={complete ? 'cheer' : 'wave'} />
      <p className="text-sm font-semibold text-fg-strong">
        {complete ? BADGE_SETUP_COPY.doneReady : BADGE_SETUP_COPY.doneAlmost}
      </p>
      <ul className="flex max-w-md flex-col">
        {checks.map((c) => (
          <li
            key={c.id}
            className="flex min-h-11 items-center gap-2 border-b border-border py-2 last:border-b-0"
          >
            {c.ok ? (
              <Check aria-hidden className="size-4 text-success" />
            ) : (
              <Circle aria-hidden className="size-4 text-fg-muted" />
            )}
            <span className="min-w-0 flex-1 text-sm text-fg-strong">{c.label}</span>
            {c.ok ? (
              <span className="sr-only">{COPY.ready}</span>
            ) : (
              <Button variant="outline" size="sm" onClick={() => onFix(c.id)}>
                {BADGE_SETUP_COPY.fix}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {complete ? <p className="text-sm text-fg-muted">{BADGE_SETUP_COPY.doneHint}</p> : null}
    </div>
  );
}
