import { AlertTriangle, KeyRound, Plus } from 'lucide-react';
import { TAG_IMPORT_MAX_CHARS } from '@/shared/contracts/nfc-tag-keysets.ts';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { Callout, ChoiceGroup, FileDrop } from '@/web/ui/index.ts';

const C = KEYSET_COPY.import;

/** The CSV, and whether its keys are added or replace the keys of tags already here. */
export function ImportFileStep({
  name,
  error,
  checking,
  replace,
  onFile,
  onReplace,
}: {
  name: string;
  error: string;
  checking: boolean;
  replace: boolean;
  onFile: (file: File) => void;
  onReplace: (replace: boolean) => void;
}) {
  return (
    <>
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <FileDrop
        accept=".csv,.txt,text/csv,text/plain"
        maxBytes={TAG_IMPORT_MAX_CHARS}
        label={name || C.drop}
        hint={C.help}
        disabled={checking}
        autoFocus
        onFiles={([file]) => file && onFile(file)}
      />
      <ChoiceGroup
        label="Tags already here"
        idPrefix="import-mode"
        value={replace ? 'replace' : 'add'}
        onChange={(v) => !checking && onReplace(v === 'replace')}
        sections={[
          {
            options: [
              {
                value: 'add',
                label: 'Add tags',
                line: 'Tags already in this organization are skipped.',
                icon: Plus,
              },
              {
                value: 'replace',
                label: 'Replace keys',
                line: 'New keys for tags already in this organization.',
                icon: KeyRound,
                tag: { icon: AlertTriangle, text: 'Old keys stop working', tone: 'warn' },
              },
            ],
          },
        ]}
      />
    </>
  );
}
