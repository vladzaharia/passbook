import { Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { KitPiece, RequirePractice } from '@/shared/contracts/scan-practice.ts';
import { useSettings } from '@/web/admin/settings/queries.ts';
import { Dialog, DialogContent, QueryFailed, useWizard, WizardDialog } from '@/web/ui/index.ts';
import {
  controlsOf,
  draftFrom,
  KIT_STEPS,
  type KitDraft,
  type KitStepId,
  kitErrors,
  requestOf,
  setupOf,
} from './print-kit-draft.ts';
import { PrintKitReview } from './print-kit-review.tsx';
import { PaperStep, PIECE_LABEL, PiecesStep, TextStep, UseStep } from './print-kit-steps.tsx';
import { PIECE_FILE, renderPiece, useSaveTrainingSetup, useTrainingSetup } from './training-api.ts';

export const DEFAULT_REHEARSAL_TITLE = 'Rehearsal Guide';

/** The org's white-label title for the practice pack. */
export function useRehearsalTitle(orgId: string): string {
  const value = useSettings(`org:${orgId}`).data?.items.find(
    (i) => i.key === 'rehearsal.title',
  )?.value;
  return typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_REHEARSAL_TITLE;
}

type Made = { piece: KitPiece; url: string }[];

function download(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/** Print staff kit: pieces, roles and use, text, paper, then review, Preview and Print. */
export function PrintKitWizard({
  session,
  requirePractice,
  onClose,
}: {
  session: { id: string; orgId: string };
  requirePractice: RequirePractice;
  onClose: () => void;
}) {
  const saved = useTrainingSetup(session.id);
  const title = useRehearsalTitle(session.orgId);
  return saved.isError ? (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Print staff kit">
        <QueryFailed error={saved.error} subject="the staff kit" />
      </DialogContent>
    </Dialog>
  ) : saved.data ? (
    <KitBody
      session={session}
      initial={draftFrom(saved.data, saved.data.setup?.requirePractice ?? requirePractice)}
      title={title}
      onClose={onClose}
    />
  ) : null;
}

function KitBody({
  session,
  initial,
  title,
  onClose,
}: {
  session: { id: string; orgId: string };
  initial: KitDraft;
  title: string;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [made, setMade] = useState<Made>();
  const save = useSaveTrainingSetup(session.id);
  const urls = useRef<string[]>([]);
  useEffect(
    () => () => {
      for (const u of urls.current) URL.revokeObjectURL(u);
    },
    [],
  );
  const set = (patch: Partial<KitDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function print() {
    await save.mutateAsync({ setup: setupOf(draft), controls: controlsOf(draft), printed: true });
    const request = requestOf(draft);
    const out: Made = [];
    for (const piece of draft.pieces) {
      const url = URL.createObjectURL(await renderPiece(session.id, piece, request));
      urls.current.push(url);
      out.push({ piece, url });
      download(url, PIECE_FILE[piece]);
    }
    setMade(out);
  }

  const errors = kitErrors(draft);
  const w = useWizard<KitStepId>({
    open: true,
    steps: KIT_STEPS.map((s) => ({
      ...s,
      summary:
        s.id === 'pieces'
          ? `${draft.pieces.length} of 4`
          : s.id === 'use'
            ? draft.roles.length
              ? `${draft.roles.length} roles`
              : undefined
            : s.id === 'paper'
              ? draft.paper[0]?.toUpperCase() + draft.paper.slice(1)
              : undefined,
    })),
    errors: errors as never,
    hints: { pieces: 'Pick a piece.', use: 'Pick a role.' },
    fieldStep: {},
    onFinish: print,
  });

  const body = () => {
    switch (w.id) {
      case 'pieces':
        return <PiecesStep draft={draft} set={set} errors={w.errors} rehearsalTitle={title} />;
      case 'use':
        return <UseStep draft={draft} set={set} />;
      case 'text':
        return <TextStep draft={draft} set={set} errors={w.errors} />;
      case 'paper':
        return <PaperStep draft={draft} set={set} />;
      default:
        return (
          <PrintKitReview
            sessionId={session.id}
            draft={draft}
            set={set}
            rehearsalTitle={title}
            onEdit={w.go}
          />
        );
    }
  };

  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Print staff kit"
      wizard={w}
      dirty={!made}
      finishLabel="Print"
      busy={save.isPending}
      result={
        made
          ? {
              title: 'Staff kit ready',
              icon: <Printer aria-hidden />,
              kind: 'done',
              onDone: onClose,
              body: (
                <ul className="m-0 grid gap-1.5 p-0 text-sm">
                  {made.map((m) => (
                    <li key={m.piece} className="list-none">
                      <a
                        className="text-accent-fg underline"
                        href={m.url}
                        download={PIECE_FILE[m.piece]}
                      >
                        {m.piece === 'practice_pack' ? title : PIECE_LABEL[m.piece]}
                      </a>
                    </li>
                  ))}
                </ul>
              ),
            }
          : undefined
      }
    >
      <div className="-mx-1 px-1 min-[760px]:h-[min(34rem,calc(100dvh-16rem))] min-[760px]:overflow-y-auto">
        {body()}
      </div>
    </WizardDialog>
  );
}
