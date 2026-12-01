import { ChevronRight } from 'lucide-react';
import type { WalletReleaseMode } from '@/shared/contracts/wallet-release.ts';
import { formatCount } from '@/web/lib/format.ts';
import { blockedWords, RELEASE_COPY } from './release-copy.ts';

type Enrolment = WalletReleaseMode['enrolments'][number];

const GROUPS = [
  ['issuing', 'Issuing'],
  ['ready', 'Ready'],
  ['blocked', 'Blocked'],
] as const;

/**
 * The enrolled organizations: a count line that opens to the list. A long list scrolls inside
 * itself, so 40 organizations never push the dry run away.
 */
export function ReleaseOrgs({ enrolments }: { enrolments: Enrolment[] }) {
  if (enrolments.length === 0) return <span className="text-fg-muted">{RELEASE_COPY.none}</span>;
  return (
    <details className="group">
      <summary className="flex min-h-6 cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 tabular-nums marker:hidden [&::-webkit-details-marker]:hidden pointer-coarse:min-h-11">
        <ChevronRight
          aria-hidden
          className="-mr-2 size-4 self-center text-fg-muted motion-safe:transition-transform group-open:rotate-90"
        />
        {GROUPS.map(([status, label]) => {
          const n = enrolments.filter((e) => e.status === status).length;
          return (
            <span key={status} className={n === 0 ? 'text-fg-subtle' : undefined}>
              <span className={n > 0 ? 'font-semibold' : undefined}>{formatCount(n)}</span>{' '}
              <span className={n > 0 ? 'text-fg-muted' : undefined}>{label}</span>
            </span>
          );
        })}
      </summary>
      <div className="mt-2 max-h-64 overflow-y-auto border-t border-border pt-2">
        {GROUPS.map(([status, label]) => {
          const rows = enrolments.filter((e) => e.status === status);
          if (rows.length === 0) return null;
          return (
            <section key={status} aria-label={label} className="py-1">
              <h4 className="text-xs font-medium text-fg-muted">
                {label} ({formatCount(rows.length)})
              </h4>
              <ul className="mt-1 flex flex-col">
                {rows.map((e) => (
                  <li key={e.orgId} className="flex flex-col py-1 sm:flex-row sm:gap-2">
                    <span className="text-fg-strong">{e.orgName}</span>
                    {e.status === 'blocked' ? (
                      <span className="text-fg-muted">{blockedWords(e)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </details>
  );
}
