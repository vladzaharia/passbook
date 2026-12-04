import { KeyRound, Lock, ShieldCheck, Upload } from 'lucide-react';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { WizardReview } from '@/web/ui/index.ts';
import type { useKeyDraft } from './key-fields.tsx';

type Draft = ReturnType<typeof useKeyDraft>;
const C = KEYSET_COPY.mode;
const SOURCE = {
  generate: { icon: ShieldCheck, title: C.generate },
  enter: { icon: KeyRound, title: C.enter },
  own: { icon: Upload, title: C.own },
} as const;

/** What the keyset will be: its name and source, and the keys entered (never their value). */
export function KeyReview({
  name,
  draft,
  onEdit,
}: {
  name: string;
  draft: Draft;
  onEdit: (id: 'keyset' | 'keys') => void;
}) {
  const generate = draft.mode === 'generate';
  const source = SOURCE[draft.mode];
  return (
    <WizardReview<'keyset' | 'keys'>
      onEdit={onEdit}
      consequences={[
        {
          icon: Lock,
          text: generate ? 'The keys are shown once, after you create it.' : KEYSET_COPY.entered,
        },
      ]}
      sections={[
        {
          id: 'keyset',
          title: 'Keyset',
          rows: [
            { icon: KeyRound, title: name },
            { icon: source.icon, title: source.title, line: 'Source' },
          ],
        },
        ...(generate
          ? []
          : [
              {
                id: 'keys' as const,
                title: 'Keys',
                rows: [
                  { icon: KeyRound, title: 'Meta key', meta: 'Entered' },
                  ...(draft.mode === 'enter'
                    ? [
                        { icon: KeyRound, title: 'File key', meta: 'Entered' },
                        {
                          icon: ShieldCheck,
                          title: draft.diversify ? 'Key per tag, derived' : 'One key for all tags',
                        },
                      ]
                    : []),
                ],
              },
            ]),
      ]}
    />
  );
}
