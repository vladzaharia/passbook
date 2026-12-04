import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { pluralize } from '@/web/lib/format.ts';
import { buttonVariants } from '@/web/ui/button-variants.ts';
import type { ImportResult } from './api.ts';
import { fill } from './words.ts';

const C = KEYSET_COPY.import;

const quote = (v: string) => `"${v.replaceAll('"', '""')}"`;

/** The skipped rows as a CSV: line, tag ID, reason. */
function SkippedDownload({ result }: { result: ImportResult }) {
  const [href, setHref] = useState<string>();
  useEffect(() => {
    const lines = ['line,tag_id,reason'];
    for (const p of result.problems)
      lines.push([p.line, quote(p.uid ?? ''), quote(KEYSET_COPY.problem[p.reason])].join(','));
    const url = URL.createObjectURL(new Blob([`${lines.join('\n')}\n`], { type: 'text/csv' }));
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);
  return (
    <a
      href={href}
      download="skipped-rows.csv"
      className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'w-fit' })}
    >
      <Download aria-hidden />
      {result.moreProblems > 0
        ? `Download the first ${result.problems.length} skipped rows`
        : 'Download skipped rows'}
    </a>
  );
}

/** What the dry run found: rows ready, then each row that will be skipped. */
export function Findings({ result, replace }: { result: ImportResult; replace: boolean }) {
  const bad = result.problems.length + result.moreProblems;
  return (
    <div className="grid gap-3" aria-live="polite">
      <p className="text-sm font-medium text-fg-strong">
        {fill(replace ? C.replaceReady : C.ready, {
          ok: result.ok,
          rows: pluralize(result.rows, 'row'),
        })}
      </p>
      {bad > 0 ? (
        <>
          <div className="max-h-64 overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Rows that will be skipped</caption>
              <thead className="bg-surface-sunken text-xs text-fg-muted">
                <tr>
                  <th scope="col" className="px-3 py-1.5 font-medium">
                    Line
                  </th>
                  <th scope="col" className="px-3 py-1.5 font-medium">
                    Tag ID
                  </th>
                  <th scope="col" className="px-3 py-1.5 font-medium">
                    Skipped because
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.problems.map((p) => (
                  <tr key={`${p.line}-${p.reason}`} className="border-t border-border">
                    <td className="px-3 py-1.5 tabular-nums">{p.line}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">{p.uid ?? '—'}</td>
                    <td className="px-3 py-1.5">{KEYSET_COPY.problem[p.reason]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {result.moreProblems > 0 ? (
              <p className="border-t border-border px-3 py-2 text-sm text-fg-muted">
                and {result.moreProblems} more
              </p>
            ) : null}
          </div>
          <SkippedDownload result={result} />
        </>
      ) : null}
    </div>
  );
}
