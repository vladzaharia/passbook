import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { CreateTagKeysetSchema } from '@/shared/contracts/nfc-tags.ts';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { FormField, Input, toast, useWizard, WizardDialog } from '@/web/ui/index.ts';
import type { MadeKeyset } from './api.ts';
import { KeyInputs, ModeTiles, useKeyDraft } from './key-fields.tsx';
import { KeyReview } from './key-review.tsx';
import { KeysReveal } from './keys-reveal.tsx';

type Body = z.infer<typeof CreateTagKeysetSchema>;
const SOURCE = { generate: 'Generated', enter: 'Entered', own: 'Imported per tag' } as const;
const MODES = ['generate', 'enter', 'own'] as const;
const HINTS = { keyset: 'Name the keyset.', keys: 'Fix the keys.' };
const FIELD_STEP = {
  name: 'keyset',
  generate: 'keyset',
  metaKey: 'keys',
  fileKey: 'keys',
  diversify: 'keys',
  perTag: 'keys',
} as const;

/** A keyset in three steps: its name and how its keys come, the keys (not for Generate), Review. */
export function NewKeysetDialog({
  create,
  onClose,
}: {
  create: (body: Body) => Promise<MadeKeyset>;
  onClose: () => void;
}) {
  const draft = useKeyDraft('generate');
  const [name, setName] = useState('');
  const [made, setMade] = useState<MadeKeyset>();
  const { meta, file } = draft.trimmed;
  const body: Body =
    draft.mode === 'generate'
      ? { name: name.trim(), generate: true, diversify: true }
      : draft.mode === 'own'
        ? { name: name.trim(), perTag: true, metaKey: meta }
        : {
            name: name.trim(),
            diversify: draft.diversify,
            ...(draft.confirmShared && !draft.diversify ? { confirmShared: true as const } : {}),
            metaKey: meta,
            fileKey: file,
          };
  const keysOk = draft.mode === 'generate' || CreateTagKeysetSchema.safeParse(body).success;
  const generate = draft.mode === 'generate';
  const sharedOk = draft.mode !== 'enter' || draft.diversify || draft.confirmShared;

  const w = useWizard({
    open: true,
    steps: [
      {
        id: 'keyset',
        title: 'Keyset',
        heading: 'Name the keyset',
        summary: name.trim() ? `${name.trim()} · ${SOURCE[draft.mode]}` : undefined,
      },
      {
        id: 'keys',
        title: 'Keys',
        heading: 'Enter the keys',
        summary: `${draft.mode === 'enter' ? 2 : 1} ${draft.mode === 'enter' ? 'keys' : 'key'}`,
        skip: generate,
        skipSummary: 'Generated',
      },
      { id: 'review', title: 'Review', heading: 'Check and create' },
    ],
    errors: {
      keyset: name.trim() ? undefined : { name: 'Enter a name.' },
      keys: !keysOk
        ? { keys: 'A key is 32 hex digits.' }
        : sharedOk
          ? undefined
          : { keys: KEYSET_COPY.sharedNeeded },
    },
    hints: HINTS,
    fieldStep: FIELD_STEP,
    onFinish: async () => {
      const result = await create(body);
      if (result.keys) setMade(result);
      else {
        toast.success(KEYSET_COPY.entered);
        onClose();
      }
    },
  });

  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={KEYSET_COPY.add}
      wizard={w}
      dirty={name !== '' || draft.dirty}
      finishLabel="Create keyset"
      result={
        made?.keys
          ? {
              title: `Keys of ${made.name}`,
              icon: <KeyRound aria-hidden />,
              kind: 'reveal',
              body: <KeysReveal keyset={{ ...made, keys: made.keys }} />,
              onDone: onClose,
            }
          : undefined
      }
    >
      {w.id === 'keyset' ? (
        <>
          <FormField label="Name" required error={w.errors.name}>
            {(props) => (
              <Input
                {...props}
                data-autofocus
                value={name}
                maxLength={40}
                placeholder="Staff badges"
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </FormField>
          <ModeTiles modes={MODES} draft={draft} legend="Source" onCommit={w.next} />
        </>
      ) : null}
      {w.id === 'keys' ? (
        <KeyInputs draft={draft} error={w.errors.keys} diversifyChoice autoFocus />
      ) : null}
      {w.id === 'review' ? <KeyReview name={name.trim()} draft={draft} onEdit={w.go} /> : null}
    </WizardDialog>
  );
}
