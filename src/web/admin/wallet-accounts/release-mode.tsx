import type { ReactNode } from 'react';
import type { WalletReleaseMode } from '@/shared/contracts/wallet-release.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatCount } from '@/web/lib/format.ts';
import { useChangeCount } from '@/web/lib/motion.ts';
import { CountUp } from '@/web/ui/index.ts';
import { checkWords } from './copy.ts';
import { CheckPill } from './credential-row.tsx';
import { ReleaseApply } from './release-apply.tsx';
import {
  COUNT_WORDS,
  FACT_WORDS,
  HEADLINE_TONE,
  HEADLINE_WORDS,
  headlineOf,
  MODE_WORDS,
  RELEASE_COPY,
  templateRows,
} from './release-copy.ts';
import { ReleaseOrgs } from './release-orgs.tsx';

const RAIL = {
  neutral: 'border-border-strong',
  warning: 'border-warning',
  success: 'border-success',
  danger: 'border-danger',
} as const satisfies Record<(typeof HEADLINE_TONE)[keyof typeof HEADLINE_TONE], string>;

const TEXT = {
  neutral: 'text-fg-muted',
  warning: 'text-warning',
  success: 'text-success',
  danger: 'text-danger',
} as const satisfies Record<keyof typeof RAIL, string>;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="mb-1.5 min-w-0 text-fg-strong @md:mb-0">{children}</dd>
    </>
  );
}

/** Only what exists: the non-zero counts, or one quiet "None". */
function Counts({ items }: { items: readonly (readonly [string, number])[] }) {
  const some = items.filter(([, n]) => n > 0);
  if (some.length === 0) return <span className="text-fg-subtle">{RELEASE_COPY.none}</span>;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-0.5 tabular-nums">
      {some.map(([label, n]) => (
        <li key={label} className="flex gap-1.5">
          <span className="font-semibold">{formatCount(n)}</span>
          <span className="text-fg-muted">{label}</span>
        </li>
      ))}
    </ul>
  );
}

function Figure({ value, label }: { value: number; label: string }) {
  return (
    <span className="flex items-baseline gap-1.5 text-sm text-fg-muted tabular-nums">
      <CountUp value={value} className="text-lg font-semibold text-fg-strong" />
      {label}
    </span>
  );
}

/** One provider in one mode: a column of the same blocks as its sibling. */
export function ReleaseMode({ release }: { release: WalletReleaseMode }) {
  const { provider, mode, state } = release;
  const label = MODE_WORDS[mode];
  const headline = headlineOf(release);
  const tone = HEADLINE_TONE[headline];
  const changed = useChangeCount(headline);
  const issuing = release.enrolments.filter((e) => e.status === 'issuing').length;
  const empty =
    release.credentials.length === 0 &&
    release.enrolments.length === 0 &&
    templateRows.every(([key]) => release.templates[key] === 0) &&
    release.instances.open === 0 &&
    release.instances.retired === 0;
  const ready = release.enrolments.filter((e) => e.status === 'ready').length;
  return (
    <section
      aria-label={`${label} release`}
      data-headline={headline}
      className={cn(
        'flex min-w-0 flex-col gap-4 border-t-2 pt-3',
        '@2xl:row-span-4 @2xl:grid @2xl:grid-rows-subgrid',
        RAIL[tone],
      )}
    >
      <header className="flex min-w-0 flex-col gap-1">
        <h3 className="text-sm font-medium text-fg-muted">{label}</h3>
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <p
            key={changed}
            className={cn(
              'text-2xl leading-tight font-semibold motion-safe:animate-[wl-fade-in_240ms_ease-out]',
              TEXT[tone],
            )}
          >
            {HEADLINE_WORDS[headline]}
          </p>
          {headline === 'issuing' ? (
            <div className="flex basis-full flex-wrap gap-x-5 gap-y-1 @md:basis-auto">
              <Figure
                value={issuing}
                label={issuing === 1 ? COUNT_WORDS.organization : COUNT_WORDS.organizations}
              />
              <Figure value={release.instances.open} label={COUNT_WORDS.openCopies} />
            </div>
          ) : headline === 'ready' && ready > 0 ? (
            <Figure value={ready} label={COUNT_WORDS.organizationsReady} />
          ) : null}
        </div>
      </header>
      {empty ? null : (
        <dl className="grid grid-cols-1 content-start gap-x-6 gap-y-0.5 @md:grid-cols-[7.5rem_minmax(0,1fr)] @md:gap-y-2 text-sm">
          <Fact label={FACT_WORDS.credential}>
            {release.credentials.length === 0 ? (
              <span className="text-fg-subtle">{RELEASE_COPY.none}</span>
            ) : (
              <ul className="flex flex-col gap-1">
                {release.credentials.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-xs">…{c.identityHint}</span>
                    <CheckPill credential={c} />
                    {c.lastCheck?.ok === false ? (
                      <span className="text-danger">{checkWords(c.lastCheck.code)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Fact>
          <Fact label={FACT_WORDS.templates}>
            <Counts
              items={templateRows.map(([key, words]) => [words, release.templates[key]] as const)}
            />
          </Fact>
          <Fact label={FACT_WORDS.copies}>
            <Counts
              items={[
                [COUNT_WORDS.open, release.instances.open],
                [COUNT_WORDS.retired, release.instances.retired],
              ]}
            />
          </Fact>
        </dl>
      )}
      {empty ? null : <ReleaseOrgs enrolments={release.enrolments} label={label} />}
      <ReleaseApply
        provider={provider}
        mode={mode}
        modeLabel={label}
        released={state === 'released'}
      />
    </section>
  );
}
