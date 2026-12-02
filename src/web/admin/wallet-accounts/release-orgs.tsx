import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { WalletReleaseMode } from '@/shared/contracts/wallet-release.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatCount } from '@/web/lib/format.ts';
import { SegmentedControl } from '@/web/ui/index.ts';
import { blockedWords, FACT_WORDS, GROUP_WORDS, RELEASE_COPY } from './release-copy.ts';

type Enrolment = WalletReleaseMode['enrolments'][number];
type Group = Enrolment['status'];

const GROUPS = (Object.keys(GROUP_WORDS) as Group[]).map((g) => [g, GROUP_WORDS[g]] as const);

/** Two soft shadows that show only on the side of the list that has more rows. */
const SCROLL_SHADOW = [
  'linear-gradient(var(--pk-surface-raised) 30%, transparent)',
  'linear-gradient(transparent, var(--pk-surface-raised) 70%) bottom',
  'radial-gradient(farthest-side at 50% 0, color-mix(in oklab, currentColor 22%, transparent), transparent)',
  'radial-gradient(farthest-side at 50% 100%, color-mix(in oklab, currentColor 22%, transparent), transparent) bottom',
].join(', ');

function GroupList({ rows, status, name }: { rows: Enrolment[]; status: Group; name: string }) {
  return (
    <ul
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area is reachable by keyboard
      tabIndex={0}
      aria-label={name}
      className="max-h-56 overflow-y-auto overscroll-contain rounded-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
      style={{
        background: SCROLL_SHADOW,
        backgroundRepeat: 'no-repeat',
        backgroundSize: '100% 2.5rem, 100% 2.5rem, 100% 0.75rem, 100% 0.75rem',
        backgroundAttachment: 'local, local, scroll, scroll',
      }}
    >
      {rows.map((e) => (
        <li key={e.orgId} className="flex flex-col py-1 sm:flex-row sm:gap-2">
          <span className="text-fg-strong">{e.orgName}</span>
          {status === 'blocked' ? <span className="text-fg-muted">{blockedWords(e)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The enrolled organizations: a count line that opens to one group at a time, so Ready and
 * Blocked are a tap away however long Issuing is. A long group scrolls inside itself.
 */
export function ReleaseOrgs({ enrolments, label }: { enrolments: Enrolment[]; label: string }) {
  const counts = GROUPS.map(([status, words]) => ({
    status,
    words,
    rows: enrolments.filter((e) => e.status === status),
  }));
  const first = counts.find((c) => c.rows.length > 0)?.status ?? 'issuing';
  const [picked, setPicked] = useState<Group | null>(null);
  const active = counts.some((c) => c.status === picked && c.rows.length > 0)
    ? (picked ?? first)
    : first;
  const rows = enrolments.filter((e) => e.status === active);
  const words = GROUPS.find(([status]) => status === active)?.[1] ?? '';
  if (enrolments.length === 0)
    return (
      <div className="flex gap-4 text-sm">
        <span className="text-fg-muted @md:w-32">{FACT_WORDS.organizations}</span>
        <span className="text-fg-subtle">{RELEASE_COPY.none}</span>
      </div>
    );
  return (
    <details className="group text-sm">
      <summary className="flex min-h-6 cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 rounded-md tabular-nums outline-offset-2 marker:hidden focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center @md:w-32 gap-1 text-fg-muted">
          <ChevronRight
            aria-hidden
            className="size-4 motion-safe:transition-transform group-open:rotate-90"
          />
          {FACT_WORDS.organizations}
        </span>
        {counts.map((c) => (
          <span
            key={c.status}
            className={cn('group-open:hidden', c.rows.length === 0 && 'text-fg-subtle')}
          >
            <span className={cn(c.rows.length > 0 && 'font-semibold')}>
              {formatCount(c.rows.length)}
            </span>{' '}
            <span className={cn(c.rows.length > 0 && 'text-fg-muted')}>{c.words}</span>
          </span>
        ))}
      </summary>
      <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
        <SegmentedControl
          label={`${label} ${FACT_WORDS.organizations.toLowerCase()}`}
          block
          value={active}
          onValueChange={setPicked}
          options={counts.map((c) => ({
            value: c.status,
            label: `${c.words} ${formatCount(c.rows.length)}`,
            disabled: c.rows.length === 0,
          }))}
        />
        <GroupList
          rows={rows}
          status={active}
          name={`${words} ${FACT_WORDS.organizations.toLowerCase()}`}
        />
      </div>
    </details>
  );
}
