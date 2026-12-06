import { useState } from 'react';
import type { PracticeRound } from '@/shared/contracts/scan-practice.ts';
import {
  TrainingDetailSchema,
  type TrainingStaffRow,
} from '@/shared/contracts/scan-training-progress.ts';
import { STAFF_TRAINING_COPY as C } from '@/shared/copy/scan-practice-staff.ts';
import { api } from '@/web/lib/api.ts';
import { resetPracticeConfirm, undoSignOffConfirm } from '@/web/lib/confirms.ts';
import { CheckboxField, ConfirmDialog, FormDialog, toast } from '@/web/ui/index.ts';
import { staffPath } from './staff-dialogs.tsx';
import { ROUND_LABEL } from './staff-training.ts';

type Action = 'sign-off' | 'undo-sign-off' | 'reset-practice';

export type TrainingDialog = {
  type: 'train-signoff' | 'train-undo' | 'train-reset';
  name: string;
  id: string;
  row: TrainingStaffRow;
};

const post = (orgId: string, id: string, action: Action, rounds: PracticeRound[]) =>
  api.post(
    `${staffPath(id)}/training/${action}`,
    TrainingDetailSchema,
    { rounds },
    { query: { orgId } },
  );

export const canSignOff = (row: TrainingStaffRow | undefined) =>
  Boolean(row?.rounds.some((r) => r.needed && !r.signedOff));
export const canUndo = (row: TrainingStaffRow | undefined) =>
  Boolean(row?.rounds.some((r) => r.signedOff));
export const canReset = (row: TrainingStaffRow | undefined) =>
  Boolean(row?.rounds.some((r) => r.state !== 'not_started'));

function SignOffDialog({
  orgId,
  dialog,
  onClose,
  onDone,
}: {
  orgId: string;
  dialog: TrainingDialog;
  onClose: () => void;
  onDone: () => void;
}) {
  const open = dialog.row.rounds.filter((r) => r.needed && !r.signedOff);
  const [picked, setPicked] = useState<Set<PracticeRound>>(
    () => new Set(open.filter((r) => r.state === 'practised').map((r) => r.round)),
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={C.signOffTitle(dialog.name)}
      size="sm"
      submitLabel={C.actionSignOff}
      busy={false}
      onSubmit={async () => {
        if (picked.size === 0) throw new Error(C.chooseRound);
        try {
          await post(orgId, dialog.id, 'sign-off', [...picked]);
        } finally {
          onDone();
        }
        toast.success(C.toastSignedOff);
        onClose();
      }}
    >
      <fieldset className="m-0 grid gap-1 border-0 p-0">
        {open.map((r) => (
          <CheckboxField
            key={r.round}
            label={ROUND_LABEL[r.round]}
            checked={picked.has(r.round)}
            onCheckedChange={(v) =>
              setPicked((cur) => {
                const next = new Set(cur);
                if (v === true) next.add(r.round);
                else next.delete(r.round);
                return next;
              })
            }
          />
        ))}
      </fieldset>
    </FormDialog>
  );
}

/** Sign off picks rounds; undo and reset take every round that has one to take back. */
export function StaffTrainingDialogs({
  orgId,
  dialog,
  onClose,
  onDone,
}: {
  orgId: string;
  dialog: TrainingDialog;
  onClose: () => void;
  onDone: () => void;
}) {
  if (dialog.type === 'train-signoff')
    return <SignOffDialog orgId={orgId} dialog={dialog} onClose={onClose} onDone={onDone} />;
  const undo = dialog.type === 'train-undo';
  const rounds = dialog.row.rounds
    .filter((r) => (undo ? r.signedOff : r.state !== 'not_started'))
    .map((r) => r.round);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      {...(undo ? undoSignOffConfirm(dialog.name) : resetPracticeConfirm(dialog.name))}
      onConfirm={async () => {
        try {
          await post(orgId, dialog.id, undo ? 'undo-sign-off' : 'reset-practice', rounds);
        } finally {
          onDone();
        }
        toast.success(undo ? C.toastUndone : C.toastReset);
      }}
    />
  );
}
