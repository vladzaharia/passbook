import { useState } from 'react';
import { DiscardDialog, SaveBar } from '@/web/ui/index.ts';

const word = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Appears with the first edit: the count, the problems, Discard (asks first) and Review and save. */
export function MatrixSaveBar({
  changes,
  problems,
  saving,
  onReview,
  onDiscard,
}: {
  changes: number;
  problems: number;
  saving: boolean;
  onReview: () => void;
  onDiscard: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <SaveBar
        dirty={changes > 0}
        saving={saving}
        label={`${word(changes, 'change')}${problems ? `, ${word(problems, 'problem')}` : ''}`}
        saveLabel="Review and save"
        onSave={onReview}
        onDiscard={() => setConfirm(true)}
      />
      <DiscardDialog open={confirm} onOpenChange={setConfirm} onDiscard={onDiscard} />
    </>
  );
}
