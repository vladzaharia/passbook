import type { ReactNode } from 'react';
import type { WalletReleaseMode } from '@/shared/contracts/wallet-release.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatCount } from '@/web/lib/format.ts';
import { StatusPill } from '@/web/ui/index.ts';
import { checkWords } from './copy.ts';
import { CheckPill } from './credential-row.tsx';
import { ReleaseApply } from './release-apply.tsx';
import { RELEASE_COPY, STATE_TONE, STATE_WORDS, stateLine, templateRows } from './release-copy.ts';
import { ReleaseOrgs } from './release-orgs.tsx';

/** Every mode renders these rows in this order, so Live and Test line up side by side. */
export const RELEASE_ROWS = 6;

const RAIL = {
  neutral: 'border-border-strong',
  warning: 'border-warning',
  success: 'border-success',
} as const satisfies Record<(typeof STATE_TONE)[keyof typeof STATE_TONE], string>;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="min-w-0 text-sm text-fg-strong">{children}</dd>
    </div>
  );
}

/** Non-zero counts read strong, zeros fade, so the eye lands on what exists. */
function Counts({ items }: { items: readonly (readonly [string, number])[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
      {items.map(([label, n]) => (
        <li key={label} className={cn('flex gap-1.5', n === 0 && 'text-fg-subtle')}>
          <span className={cn(n > 0 && 'font-semibold text-fg-strong')}>{formatCount(n)}</span>
          <span className={n > 0 ? 'text-fg-muted' : undefined}>{label}</span>
        </li>
      ))}
    </ul>
  );
}

/** One provider in one mode: a column of the same rows as its sibling. */
export function ReleaseMode({ release }: { release: WalletReleaseMode }) {
  const { provider, mode, state } = release;
  const label = mode === 'live' ? 'Live' : 'Test';
  const line = stateLine(provider, state);
  return (
    <section
      aria-label={`${label} release`}
      data-state={state}
      className={cn(
        'flex min-w-0 flex-col gap-4 border-t-2 pt-4',
        '@2xl:row-span-6 @2xl:grid @2xl:grid-rows-subgrid',
        RAIL[STATE_TONE[state]],
      )}
    >
      <header className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold text-fg-strong">{label}</h3>
          <StatusPill status={`release_${state}`} tone={STATE_TONE[state]}>
            {STATE_WORDS[state]}
          </StatusPill>
        </div>
        {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
      </header>
      <dl className="contents">
        <Row label="Credentials">
          {release.credentials.length === 0 ? (
            <span className="text-warning">{RELEASE_COPY.noCredentials}</span>
          ) : (
            <ul className="flex flex-col gap-1">
              {release.credentials.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs">…{c.identityHint}</span>
                  <CheckPill credential={c} />
                  {c.lastCheck?.ok === false ? (
                    <span className="text-danger">{checkWords(c.lastCheck.code)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label="Templates">
          <Counts
            items={templateRows.map(([key, words]) => [words, release.templates[key]] as const)}
          />
        </Row>
        <Row label="Wallet copies">
          <Counts
            items={[
              ['Open', release.instances.open],
              ['Retired', release.instances.retired],
            ]}
          />
        </Row>
        <Row label="Organizations">
          <ReleaseOrgs enrolments={release.enrolments} />
        </Row>
      </dl>
      <ReleaseApply
        provider={provider}
        mode={mode}
        modeLabel={label}
        released={state === 'released'}
      />
    </section>
  );
}
