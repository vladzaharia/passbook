import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { pluralize } from '@/web/lib/format.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { toast, useWizard, WizardDialog } from '@/web/ui/index.ts';
import type { ImportResult, Keyset } from './api.ts';
import { ImportFileStep } from './import-file-step.tsx';
import { Findings } from './import-findings.tsx';
import { ImportReview } from './import-review.tsx';
import { fill } from './words.ts';

const C = KEYSET_COPY.import;

type Run = (body: { csv: string; dryRun: boolean; replace?: boolean }) => Promise<ImportResult>;

/**
 * Import supplier-personalised tags in three steps: File (the CSV and whether to replace keys),
 * Check (what a dry run finds), Review (the finish imports the ready rows). The file is read here
 * and sent; keys are never shown back.
 */
export function ImportDialog({
  keyset,
  run,
  onClose,
}: {
  keyset: Keyset;
  run: Run;
  onClose: () => void;
}) {
  const [csv, setCsv] = useState('');
  const [name, setName] = useState('');
  const [result, setResult] = useState<ImportResult>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [replace, setReplace] = useState(false);
  const [done, setDone] = useState<ImportResult>();
  const skippedNext =
    done && done.problems.length + done.moreProblems > 0
      ? [{ title: 'Skipped rows stay out', line: 'Fix them and import them again.' }]
      : [];

  // What the next check reads. State is a render behind: a choice made while the file is still being read or
  // checked would otherwise be checked as the other mode, or dropped.
  const now = useRef({ csv: '', replace: false, check: 0 });

  /** The latest check wins: an answer to an earlier file or mode is ignored. */
  async function dryRun(text: string, on: boolean) {
    const mine = ++now.current.check;
    setChecking(true);
    setError('');
    setResult(undefined);
    try {
      const next = await run({ csv: text, dryRun: true, ...(on ? { replace: true } : {}) });
      if (mine === now.current.check) setResult(next);
    } catch (cause) {
      if (mine === now.current.check) setError(errorMessage(cause));
    } finally {
      if (mine === now.current.check) setChecking(false);
    }
  }
  async function pick(file: File) {
    const mine = ++now.current.check;
    // The previous file's text must not be re-checked by a mode toggle while this one reads.
    now.current.csv = '';
    setChecking(true);
    setError('');
    setResult(undefined);
    try {
      const text = await file.text();
      if (mine !== now.current.check) return;
      now.current.csv = text;
      setCsv(text);
      setName(file.name);
      await dryRun(text, now.current.replace);
    } catch (cause) {
      // A later pick owns the state; a failed read of an older file must not wipe it.
      if (mine !== now.current.check) return;
      setChecking(false);
      now.current.csv = '';
      setCsv('');
      setName('');
      setError(errorMessage(cause));
    }
  }
  async function toggle(on: boolean) {
    now.current.replace = on;
    setReplace(on);
    if (now.current.csv) await dryRun(now.current.csv, on);
  }

  const ok = result?.ok ?? 0;
  const bad = (result?.problems.length ?? 0) + (result?.moreProblems ?? 0);
  // A step-up answer opens the shared dialog, whose Confirmed state offers this import again.
  async function finish(): Promise<void> {
    try {
      setDone(await run({ csv, dryRun: false, ...(replace ? { replace: true } : {}) }));
    } catch (cause) {
      if (!isStepUp(cause)) throw cause;
      requestStepUp({
        label: C.stepUp.label,
        retry: {
          label: C.stepUp.retry,
          run: () => finish().catch((e) => toast.error(e, C.couldNot)),
        },
      });
    }
  }
  const w = useWizard({
    open: true,
    steps: [
      { id: 'file', title: 'File', heading: 'Add the file', summary: name || undefined },
      {
        id: 'check',
        title: 'Check',
        heading: 'Check the rows',
        summary: result ? `${ok} ok · ${bad} skipped` : undefined,
      },
      { id: 'review', title: 'Review', heading: replace ? 'Check and re-key' : 'Check and import' },
    ],
    errors: {
      file: checking || !result ? { file: 'Add a file.' } : undefined,
      check: ok === 0 ? { rows: 'No rows are ready.' } : undefined,
    },
    hints: { file: checking ? 'Checking the file.' : 'Add a file.', check: 'No rows are ready.' },
    fieldStep: {},
    onFinish: finish,
  });

  function another() {
    setDone(undefined);
    now.current = { csv: '', replace: false, check: now.current.check + 1 };
    setCsv('');
    setName('');
    setResult(undefined);
    setReplace(false);
    w.reset();
  }

  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${C.title} to ${keyset.name}`}
      wizard={w}
      dirty={csv !== ''}
      finishLabel={replace ? 'Re-key tags' : 'Import tags'}
      {...(replace ? { finishTone: 'danger' as const } : {})}
      busy={checking}
      result={
        done
          ? {
              title: fill(replace ? C.replaced : C.added, { tags: pluralize(done.added, 'tag') }),
              icon: <Upload aria-hidden />,
              next: replace
                ? [
                    { title: 'Rewrite each tag', line: 'Tags still on the old keys stop working.' },
                    ...skippedNext,
                  ]
                : [{ title: 'Scanners sync', line: 'Tags work within a minute.' }, ...skippedNext],
              secondary: { label: 'Import another', onSelect: another },
              onDone: onClose,
            }
          : undefined
      }
    >
      {w.id === 'file' ? (
        <ImportFileStep
          name={name}
          error={error}
          checking={checking}
          replace={replace}
          onFile={(file) => void pick(file)}
          onReplace={(on) => void toggle(on)}
        />
      ) : null}
      {w.id === 'check' && result ? <Findings result={result} replace={replace} /> : null}
      {w.id === 'review' && result ? (
        <ImportReview name={name} result={result} replace={replace} onEdit={w.go} />
      ) : null}
    </WizardDialog>
  );
}
