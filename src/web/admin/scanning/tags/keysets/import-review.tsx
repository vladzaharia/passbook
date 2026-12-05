import { AlertTriangle, FileText, KeyRound, ListChecks, Nfc, Plus } from 'lucide-react';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { rekeyTagsConfirm } from '@/web/lib/confirms.ts';
import { pluralize } from '@/web/lib/format.ts';
import { WizardReview } from '@/web/ui/index.ts';
import type { ImportResult } from './api.ts';
import { fill } from './words.ts';

const C = KEYSET_COPY.import;

/** The file, what the check found, and what the import does. */
export function ImportReview({
  name,
  result,
  replace,
  onEdit,
}: {
  name: string;
  result: ImportResult;
  replace: boolean;
  onEdit: (id: 'file' | 'check') => void;
}) {
  const bad = result.problems.length + result.moreProblems;
  return (
    <WizardReview<'file' | 'check'>
      onEdit={onEdit}
      consequences={[
        replace
          ? { icon: AlertTriangle, text: rekeyTagsConfirm(result.ok).description }
          : {
              icon: Nfc,
              text: `${pluralize(result.ok, 'tag')} ${result.ok === 1 ? 'works' : 'work'} at the next scanner sync.`,
            },
      ]}
      sections={[
        {
          id: 'file',
          title: 'File',
          rows: [
            { icon: FileText, title: name },
            replace
              ? { icon: KeyRound, title: 'Replace keys', line: 'Tags already in this organization' }
              : { icon: Plus, title: 'Add tags' },
          ],
        },
        {
          id: 'check',
          title: 'Result',
          rows: [
            {
              icon: ListChecks,
              title: fill(replace ? C.replaceReady : C.ready, {
                ok: result.ok,
                rows: pluralize(result.rows, 'row'),
              }),
              ...(bad > 0 ? { meta: `${bad} skipped` } : {}),
            },
          ],
        },
      ]}
    />
  );
}
