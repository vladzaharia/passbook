import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Download, Mail, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { PassImportDto } from '@/shared/contracts/pass-imports.ts';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { orgPath } from '../../../lib/scope.ts';
import { Badge, Button, ConfirmDialog, type ResultSpec, toast, useNow } from '../../../ui/index.ts';
import { handOffToConnection } from '../../connections/import-handoff.ts';
import { ChangeTheseLink } from '../change/entry-links.tsx';
import { downloadImportFile, emailTheRest } from './api.ts';
import type { UndoResult } from './api-run.ts';
import { FailedRows } from './failed-rows.tsx';
import { ImportWizard, useImportSummary } from './import-wizard.tsx';
import { Counters, RunningCard } from './run-card.tsx';
import { stateBadge } from './state-tone.ts';
import { STEP } from './steps.ts';
import { canUndo, UndoCard, UndoSummary } from './undo-card.tsx';

/** Step four: the run, then what it did and the undo window. */
export function ImportResults({
  imp,
  orgId,
  canSync,
  canOperate,
}: {
  imp: PassImportDto;
  orgId: string;
  canSync: boolean;
  /** Results links, mail and undo need `passes:operate`; the error file needs only read. */
  canOperate: boolean;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const now = useNow(60_000);
  const summary = useImportSummary(imp, orgId);
  const [local, setUndo] = useState<UndoResult>();
  // The server keeps the undo: a reload shows it, and a run in progress polls.
  const undo = local ?? (imp.undo?.state === 'failed' ? undefined : imp.undo);
  const [mailing, setMailing] = useState(false);
  const [confirmMail, setConfirmMail] = useState(false);
  const p = imp.progress;
  const skipped = (imp.counts?.errors ?? 0) + (p?.skipped ?? 0);
  const holding = (imp.emailHoldUntil ?? 0) > now;
  const save = (file: 'errors.csv' | 'results.csv') =>
    downloadImportFile(imp.id, orgId, file).catch((e: unknown) =>
      toast.error(e, C.results.couldNotDownload),
    );

  async function mail() {
    setMailing(true);
    try {
      const r = await emailTheRest(qc, imp.id, orgId);
      toast.sent(C.results.emailed(r.sent, r.skipped));
    } catch (e) {
      toast.error(e, C.results.couldNotEmail);
    } finally {
      setMailing(false);
    }
  }

  const total = p ? p.created + p.updated : 0;
  const finish = () => void navigate({ href: `${orgPath(orgId, '/passes')}?importId=${imp.id}` });
  const again = () => void navigate({ href: orgPath(orgId, '/passes/import') });
  const emails = imp.email;
  const next: { title: string; line?: string }[] = [
    ...(emails && !undo
      ? [
          {
            title: C.done.emailsTitle,
            line: holding ? C.done.emailsHeldLine : C.done.emailsLine,
          },
        ]
      : []),
    ...(canOperate && !undo && canUndo(imp, now)
      ? [{ title: C.done.undoTitle, line: C.done.undoLine }]
      : []),
  ];
  const body = p ? (
    <div className="flex flex-col gap-5 text-left">
      {imp.state === 'failed' && !undo ? (
        <div>
          <Badge tone="danger">{stateBadge(imp).label}</Badge>
        </div>
      ) : null}
      {undo ? null : <Counters imp={imp} />}
      {undo ? (
        <UndoSummary result={undo} />
      ) : canOperate ? (
        <UndoCard imp={imp} orgId={orgId} onUndone={setUndo} />
      ) : null}
      <FailedRows imp={imp} orgId={orgId} />
      <div className="flex flex-wrap items-center gap-2">
        {canOperate && !undo && p.created + p.updated > 0 ? (
          <ChangeTheseLink orgId={orgId} importId={imp.id} />
        ) : null}
        {canOperate && !undo ? (
          <Button
            variant="outline"
            iconStart={<Download aria-hidden />}
            onClick={() => save('results.csv')}
          >
            {C.results.download}
          </Button>
        ) : null}
        {imp.errorFile && skipped > 0 ? (
          <Button
            variant="ghost"
            iconStart={<Download aria-hidden />}
            onClick={() => save('errors.csv')}
          >
            {C.results.skippedRowsN(skipped)}
          </Button>
        ) : null}
        {canOperate && p.notEmailed > 0 && !holding && !undo ? (
          <Button
            variant="outline"
            iconStart={<Mail aria-hidden />}
            loading={mailing}
            onClick={() => setConfirmMail(true)}
          >
            {C.results.emailRest}
          </Button>
        ) : null}
        {canSync && imp.source.kind === 'url' && imp.mode === 'live' ? (
          <Button asChild variant="outline" iconStart={<RefreshCw aria-hidden />}>
            <Link
              to="/admin/connections/new"
              search={{ orgId }}
              onClick={() => handOffToConnection(imp)}
            >
              {C.results.sync}
            </Link>
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmMail}
        onOpenChange={setConfirmMail}
        title={C.results.emailRestTitle}
        description={C.results.emailRestBody(p.notEmailed)}
        confirmLabel={C.results.emailRestConfirm}
        onConfirm={async () => {
          setConfirmMail(false);
          await mail();
        }}
      />
    </div>
  ) : null;
  const running = imp.state === 'committing' || !p;
  const result: ResultSpec | undefined = running
    ? undefined
    : {
        title: undo
          ? C.undo.undone
          : imp.state === 'failed'
            ? C.results.stoppedTitle(total)
            : C.done.title(total),
        line: undo
          ? undefined
          : imp.state === 'failed'
            ? C.results.stopped
            : C.done.line(skipped, p.failed) || undefined,
        body,
        next: undo ? undefined : next,
        secondary: { label: C.results.startAgain, onSelect: again },
        doneLabel: C.results.viewPasses,
        onDone: finish,
      };

  return (
    <ImportWizard
      index={STEP.issue}
      summary={summary}
      onStep={(step) => (step === STEP.source ? again() : undefined)}
      onCancel={again}
      result={result}
      imp={imp}
      locked={running}
      bar={null}
    >
      <RunningCard imp={imp} />
    </ImportWizard>
  );
}
