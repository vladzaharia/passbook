import { KeyRound, type LucideIcon, ShieldCheck, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { CheckboxField, ChoiceGroup, FormField, Input } from '@/web/ui/index.ts';

type Mode = 'generate' | 'enter' | 'own';
const C = KEYSET_COPY.mode;
const MODES: readonly {
  value: Mode;
  label: string;
  description: string;
  icon: LucideIcon;
  tag?: { icon: LucideIcon; text: string };
}[] = [
  {
    value: 'generate',
    label: C.generate,
    description: C.generateHelp,
    icon: ShieldCheck,
  },
  { value: 'enter', label: C.enter, description: C.enterHelp, icon: KeyRound },
  { value: 'own', label: C.own, description: C.ownHelp, icon: Upload },
];

const keyInput = { autoComplete: 'off', autoCapitalize: 'off', spellCheck: false } as const;

/** How the keys come: generated and shown once, entered, or (imported tags) the meta key only. */
export function useKeyDraft(first: Mode) {
  const [mode, setMode] = useState<Mode>(first);
  const [meta, setMeta] = useState('');
  const [file, setFile] = useState('');
  const [diversify, setDiversify] = useState(true);
  const [confirmShared, setConfirmShared] = useState(false);
  return {
    mode,
    meta,
    file,
    diversify,
    confirmShared,
    setConfirmShared,
    setMode,
    setMeta,
    setFile,
    setDiversify,
    dirty: meta !== '' || file !== '' || mode !== first,
    trimmed: { meta: meta.trim(), file: file.trim() },
  };
}
type KeyDraft = ReturnType<typeof useKeyDraft>;

/** The way the keys come, as rows. */
export function ModeTiles({
  modes,
  draft,
  legend = 'Keys',
  onCommit,
}: {
  modes: readonly Mode[];
  draft: KeyDraft;
  legend?: string;
  onCommit?: () => void;
}) {
  return (
    <ChoiceGroup
      label={legend}
      idPrefix={useId()}
      value={draft.mode}
      onChange={draft.setMode}
      {...(onCommit ? { onCommit } : {})}
      sections={[
        {
          options: MODES.filter((m) => modes.includes(m.value)).map((m) => ({
            value: m.value,
            label: m.label,
            line: m.description,
            icon: m.icon,
            ...(m.tag ? { tag: m.tag } : {}),
          })),
        },
      ]}
    />
  );
}

/** The key fields the chosen mode needs; Generate needs none. */
export function KeyInputs({
  draft,
  error,
  diversifyChoice,
  autoFocus,
}: {
  draft: KeyDraft;
  error: string | undefined;
  /** A new keyset may derive a key per tag from the file key. */
  diversifyChoice: boolean;
  autoFocus?: boolean;
}) {
  if (draft.mode === 'generate') return null;
  return (
    <>
      <FormField label="Meta key (32 hex digits)" required error={error}>
        {(props) => (
          <Input
            {...props}
            {...keyInput}
            {...(autoFocus ? { 'data-autofocus': true } : {})}
            className="font-mono"
            value={draft.meta}
            maxLength={32}
            onChange={(e) => draft.setMeta(e.target.value)}
          />
        )}
      </FormField>
      {draft.mode === 'enter' ? (
        <>
          <FormField label="File key (32 hex digits)" required error={error}>
            {(props) => (
              <Input
                {...props}
                {...keyInput}
                className="font-mono"
                value={draft.file}
                maxLength={32}
                onChange={(e) => draft.setFile(e.target.value)}
              />
            )}
          </FormField>
          {diversifyChoice ? (
            <CheckboxField
              label="Derive a key per tag from this file key"
              checked={draft.diversify}
              onCheckedChange={(v) => {
                draft.setDiversify(v === true);
                draft.setConfirmShared(false);
              }}
            />
          ) : null}
          {diversifyChoice && !draft.diversify ? (
            <>
              <p className="text-sm text-fg-muted">{KEYSET_COPY.sharedWarning}</p>
              <CheckboxField
                label={KEYSET_COPY.sharedConfirm}
                checked={draft.confirmShared}
                onCheckedChange={(v) => draft.setConfirmShared(v === true)}
              />
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}
