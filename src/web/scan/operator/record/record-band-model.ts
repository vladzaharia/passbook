/** The band over a record: the headline and sub of a verdict, decided from one outcome. */
import { SCAN_COPY } from '../../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { accessLines, directionPill } from '../../machine/access-view.ts';
import type { ScanOutcome } from '../../machine/types.ts';
import { verdictLine } from '../../machine/verdict-lines.ts';
import { approvalTitle } from './record-facts.ts';
import type { Source } from './record-model.ts';

const R = OPERATOR_COPY.record;

export type Tone = 'ok' | 'hu' | 'no' | 'sys' | 'preview';

export interface Band {
  tone: Tone;
  title: string;
  sub: string | null;
  /** The pill that leads the sub: what the scan did. */
  pill: 'in' | 'out' | null;
  at: number | null;
}

/** The headline and sub of a verdict, as the result card words them; one source of words. */
export function bandOf(
  o: ScanOutcome,
  source: Source,
  opts: { now: number; desk: boolean; timeZone?: string | undefined },
): Band | null {
  if (o.kind === 'ready')
    return source === 'scan'
      ? { tone: 'preview', title: R.choose, sub: null, pill: null, at: null }
      : null;
  const held = accessLines(o, opts.now);
  const line = verdictLine(o, opts.now, { desk: opts.desk });
  const ok = o.kind === 'ok' || o.kind === 'queued';
  const noExit =
    o.reason === 'not_accepted' && o.checkIn?.direction === 'out' && o.checkIn.mode !== 'in_out';
  const noReentry =
    o.reason === 'already_done' && o.checkIn?.mode === 'in_out' && !o.checkIn.inside;
  let title: string;
  if (noExit) title = 'Check-out not allowed';
  else if (noReentry) title = 'No re-entry';
  else if (o.action?.id === 'undo') title = 'Undone';
  else if (approvalTitle(o)) title = approvalTitle(o) as string;
  else if (held) title = held.title;
  else if (o.reason === 'basic_listed' && line) title = line.headline;
  else if (ok)
    title =
      o.action?.kind === 'check_in'
        ? o.checkIn?.direction === 'out'
          ? 'Checked out'
          : SCAN_COPY.verdict.checkedIn
        : (o.action?.label ?? 'Done');
  else title = line?.headline ?? R.choose;
  const sub = noExit
    ? SCAN_COPY.verdict.noExitSub
    : noReentry
      ? SCAN_COPY.verdict.noReentrySub
      : o.kind === 'queued'
        ? R.saved
        : o.reason === 'needs_approval'
          ? null
          : (held?.sub ?? line?.sub ?? null);
  const tone: Tone = ok ? 'ok' : o.kind === 'heads_up' ? 'hu' : o.kind === 'refused' ? 'no' : 'sys';
  return { tone, title, sub, pill: directionPill(o), at: o.at };
}
