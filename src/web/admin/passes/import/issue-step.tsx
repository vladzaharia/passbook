import { FileText, FlaskConical, Mail, Undo2 } from 'lucide-react';
import type { PassImportDto } from '@/shared/contracts/pass-imports.ts';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { WizardReview, type WizardReviewSection } from '../../../ui/index.ts';
import { HOLD_CHOICES } from './api-run.ts';
import { type EmailChoice, emailable, SendRows } from './check-aside.tsx';
import { type ImportStepId, STEP } from './steps.ts';

/** What the finish will do, in the order the person decided it. */
export function IssueStep({
  imp,
  template,
  matchBy,
  matched,
  email,
  onEmail,
  onStep,
}: {
  imp: PassImportDto;
  template: string | undefined;
  matchBy: string | undefined;
  matched: string | undefined;
  email: EmailChoice;
  onEmail: (v: EmailChoice) => void;
  onStep: (step: number) => void;
}) {
  const counts = imp.counts;
  if (!counts) return null;
  const sending = email.on && emailable(imp);
  const hold = HOLD_CHOICES.find((h) => h.value === email.hold);
  const sections: WizardReviewSection<ImportStepId>[] = [
    {
      id: 'source',
      title: 'Source',
      edit: false,
      rows: [{ icon: FileText, title: imp.source.name, line: C.match.rowsCount(counts.rows) }],
    },
    {
      id: 'match',
      title: 'Match',
      items: [
        { label: C.check.template, value: template },
        { label: C.check.matchBy, value: matchBy },
        { label: C.issue.matched, value: matched },
      ],
    },
    {
      id: 'check',
      title: 'Check',
      items: [
        { label: C.check.tileNew, value: String(counts.create) },
        { label: C.check.tileUpdates, value: String(counts.update) },
        { label: C.check.tileSame, value: String(counts.unchanged) },
        { label: C.issue.skipped, value: String(counts.errors) },
      ],
    },
  ];
  return (
    <div className="flex flex-col gap-5">
      <SendRows imp={imp} value={email} onChange={onEmail} />
      <WizardReview
        level={3}
        sections={sections}
        onEdit={(id) => onStep(STEP[id])}
        consequences={[
          {
            icon: Mail,
            text: !sending
              ? C.issue.emailOff
              : hold && hold.holdMs > 0
                ? C.issue.emailHeld(hold.label)
                : (imp.emailBudget ?? 0) < counts.emailable
                  ? `${C.issue.emailNow} ${C.issue.emailCapped(imp.emailBudget ?? 0)}`
                  : C.issue.emailNow,
          },
          { icon: Undo2, text: C.issue.undoFact },
          ...(imp.mode === 'test' ? [{ icon: FlaskConical, text: C.issue.testMode }] : []),
        ]}
      />
    </div>
  );
}
