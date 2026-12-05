import type { STATEMENT_LINE_KINDS } from '../contracts/billing-statements.ts';

type LineKind = (typeof STATEMENT_LINE_KINDS)[number];

const METER_WORDS: Readonly<Record<string, string>> = {
  live_passes: 'live passes',
  passes_issued: 'passes issued',
  emails: 'emails',
};

const KIND_WORDS: Readonly<Record<LineKind, string>> = {
  plan: 'Plan',
  addon: 'Add-on',
  extra: 'Extra',
  proration: 'Plan change',
  auto_up: 'Automatic upgrade',
  addon_included: 'Add-on, included',
  addon_mapped: 'Add-on, in your plan',
  over_cap: 'Over the cap',
  event_pass: 'Event pass',
  event_pass_extra: 'Event pass, extra',
  credit: 'Credit',
  credit_carry: 'Credit carried forward',
  adjustment: 'Late usage',
};

/** The one place the words of a statement line live: the provider invoice, the portal and the emails use it. */
export function lineLabel(line: { kind: LineKind; meter?: string | null }): string {
  const word = KIND_WORDS[line.kind];
  const meter = line.meter ? (METER_WORDS[line.meter] ?? line.meter) : null;
  return meter ? `${word}: ${meter}` : word;
}
