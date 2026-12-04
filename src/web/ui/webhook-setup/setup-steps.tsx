import { ExternalLink } from 'lucide-react';
import { cn } from '../../lib/cn.ts';
import { formatMonthYear } from '../../lib/format.ts';
import { type InstructionStep, Instructions } from '../instructions/instructions.tsx';
import type { SetupStep, SetupTopic, SetupValues } from './types.ts';

export interface SetupStepsProps {
  steps: readonly SetupStep[];
  /** What `copy` fields resolve to. */
  values: SetupValues;
  topics?: readonly SetupTopic[];
  /** Done ticks persist here per connection (a convenience: nothing depends on them). */
  storageKey?: string;
  /** The provider's name: the chip on its side's steps ("In Shopify"). */
  provider?: string;
  className?: string;
}

/**
 * The guide's steps through the kit `Instructions` (an adapter for one release): the provider's
 * side names the provider in its chip, PassBook's side says "In PassBook".
 */
export function SetupSteps({
  steps,
  values,
  topics = [],
  storageKey,
  provider,
  className,
}: SetupStepsProps) {
  const mapped: InstructionStep[] = steps.map((s) => ({
    id: s.id,
    title: s.title,
    where: s.side === 'passbook' ? 'In PassBook' : provider ? `In ${provider}` : undefined,
    parts: s.parts,
    verified: s.verified,
  }));
  return (
    <Instructions
      label={provider ? `Steps in ${provider}` : 'Setup steps'}
      steps={mapped}
      values={values}
      topics={topics}
      storageKey={storageKey}
      className={className}
    />
  );
}

/** Where the guide came from: the provider's own pages, and when it was last checked against them. */
export function SetupSources({
  provider,
  consoleUrl,
  docs,
  checkedAt,
  labelsMayDiffer,
  className,
}: {
  provider: string;
  consoleUrl?: string | null | undefined;
  docs: readonly { label: string; url: string }[];
  checkedAt: string;
  /** Some topic labels were not confirmed against the provider's screen (a step says its own). */
  labelsMayDiffer?: boolean;
  className?: string;
}) {
  const link =
    'inline-flex min-h-8 items-center gap-1 rounded-sm text-fg underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11';
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-fg-muted',
        className,
      )}
    >
      <span className="flex flex-wrap items-center gap-x-4">
        {consoleUrl ? (
          <a href={consoleUrl} target="_blank" rel="noreferrer" className={link}>
            Open {provider} <ExternalLink aria-hidden className="size-3" />
            <span className="sr-only"> (new tab)</span>
          </a>
        ) : null}
        {docs.map((d) => (
          <a key={d.url} href={d.url} target="_blank" rel="noreferrer" className={link}>
            {d.label} <ExternalLink aria-hidden className="size-3" />
            <span className="sr-only"> (new tab)</span>
          </a>
        ))}
      </span>
      <span>
        {labelsMayDiffer ? 'Labels may differ. ' : ''}Checked {formatMonthYear(checkedAt)}
      </span>
    </div>
  );
}
