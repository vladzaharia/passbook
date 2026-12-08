import { useNavigate } from '@tanstack/react-router';
import { Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { KitPiece, RequirePractice } from '@/shared/contracts/scan-practice.ts';
import { REHEARSAL_DEFAULT_TITLE } from '@/shared/copy/scan-practice.ts';
import { useSettings } from '@/web/admin/settings/queries.ts';
import { leaveKitConfirm } from '@/web/lib/confirms.ts';
import { saveBlob } from '@/web/lib/save-file.ts';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  QueryFailed,
  toast,
  useWizard,
  WizardDialog,
} from '@/web/ui/index.ts';
import {
  applyFacts,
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
import { PIECE_LABEL, PiecesStep, UseStep } from './print-kit-steps.tsx';
import { PaperStep, TextStep } from './print-kit-text-paper.tsx';
import {
  PIECE_FILE,
  renderPiece,
  useSaveTrainingSetup,
  useTrainingFacts,
  useTrainingSetup,
} from './training-api.ts';

/** The org's white-label title for the practice pack. */
export function useRehearsalTitle(orgId: string): string {
  const value = useSettings(`org:${orgId}`).data?.items.find(
    (i) => i.key === 'rehearsal.title',
  )?.value;
  return typeof value === 'string' && value.trim() ? value.trim() : REHEARSAL_DEFAULT_TITLE;
}

type Made = { piece: KitPiece; url: string }[];

/** Print staff kit: pieces, roles and use, text, paper, then review, Preview and Print. */
export function PrintKitWizard({
  session,
  requirePractice,
  readOnly = false,
  onClose,
}: {
  session: { id: string; orgId: string };
  requirePractice: RequirePractice;
  /** A viewer prints the saved setup as set: Review and Print only, nothing is saved. */
  readOnly?: boolean;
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
  ) : saved.data && (!readOnly || saved.data.setup) ? (
    <KitBody
      session={session}
      initial={draftFrom(saved.data, requirePractice)}
      readOnly={readOnly}
      title={title}
      onClose={onClose}
    />
  ) : null;
}

function KitBody({
  session,
  initial,
  readOnly,
  title,
  onClose,
}: {
  session: { id: string; orgId: string };
  initial: KitDraft;
  readOnly: boolean;
  title: string;
  onClose: () => void;
}) {
  const factsQuery = useTrainingFacts(session.id);
  const facts = factsQuery.data;
  const settled = !factsQuery.isPending;
  const [start] = useState(initial);
  const [raw, setDraft] = useState(start);
  const draft = applyFacts(raw, facts, settled);
  const [leaving, setLeaving] = useState(false);
  const navigate = useNavigate();
  const told = useRef(false);
  useEffect(() => {
    if (!settled || told.current) return;
    told.current = true;
    const applied = applyFacts(start, facts);
    if (JSON.stringify(applied) !== JSON.stringify(start))
      toast.info('Some choices were turned off: this session cannot support them.');
  }, [settled, facts, start]);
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
    const setup = setupOf(draft);
    const controls = controlsOf(draft);
    if (!readOnly) await save.mutateAsync({ setup, controls, printed: false });
    const request = requestOf(draft);
    const blobs: { piece: KitPiece; blob: Blob }[] = [];
    for (const piece of draft.pieces)
      blobs.push({ piece, blob: await renderPiece(session.id, piece, request) });
    if (!readOnly) await save.mutateAsync({ setup, controls, printed: true });
    setMade(
      blobs.map(({ piece, blob }) => {
        saveBlob(blob, PIECE_FILE[piece]);
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        return { piece, url };
      }),
    );
  }

  const errors = kitErrors(draft);
  const w = useWizard<KitStepId>({
    open: true,
    steps: (readOnly ? KIT_STEPS.filter((s) => s.id === 'review') : KIT_STEPS).map((s) => ({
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
        return (
          <PiecesStep
            draft={draft}
            set={set}
            errors={w.errors}
            rehearsalTitle={title}
            lobby={facts?.lobby === true}
            loading={!settled}
          />
        );
      case 'use':
        return (
          <UseStep
            draft={draft}
            set={set}
            facts={facts}
            sessionId={session.id}
            orgId={session.orgId}
            onLeave={(e) => {
              if (raw === start) return onClose();
              e.preventDefault();
              setLeaving(true);
            }}
          />
        );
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
            onEdit={readOnly ? undefined : w.go}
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
      busy={save.isPending || !settled}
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
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        {...leaveKitConfirm()}
        onConfirm={() => {
          onClose();
          void navigate({
            to: '/admin/o/$orgId/scanning/sessions/$sessionId',
            params: { orgId: session.orgId, sessionId: session.id },
          });
        }}
      />
    </WizardDialog>
  );
}
