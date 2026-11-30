import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { tagReasonLine } from '../assign/tag-lines.ts';
import { scanIcon } from '../display/icons.ts';
import { accessLines, directionPill } from '../machine/access-view.ts';
import { admitLine } from '../machine/admit-line.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { verdictLine } from '../machine/verdict-lines.ts';
import { isDenied, outcomeNotes } from './notes.ts';

export interface VerdictViewOptions {
  density: 'full' | 'glance';
  deskApprovals: boolean;
  tagRead: boolean;
  clock: number | undefined;
  eventNote: string | null | undefined;
}

/** What the card says for an outcome: the word, its line, the layout and the notes. */
export function verdictView(o: ScanOutcome, opts: VerdictViewOptions) {
  const { density, tagRead, clock, eventNote } = opts;
  const desk = { approvals: opts.deskApprovals ? 'desk' : undefined };
  const d = o.display;
  const ok = o.kind === 'ok';
  const chip = (ok || o.kind === 'heads_up') && Boolean(o.bundle || o.group);
  // A read saved offline is a check-in the door has taken: it wears the green verdict.
  const shown = o.kind === 'queued' ? 'ok' : o.kind;
  const ready = o.kind === 'ready';
  const noExit =
    o.reason === 'not_accepted' && o.checkIn?.direction === 'out' && o.checkIn.mode !== 'in_out';
  const noReentry =
    o.reason === 'already_done' && o.checkIn?.mode === 'in_out' && !o.checkIn.inside;
  const now = o.at ?? 0;
  const line =
    tagReasonLine(o, tagRead) ??
    verdictLine(o, clock ?? Date.now(), {
      desk: desk?.approvals === 'desk',
      group: density === 'glance',
      short: density === 'glance',
    });
  const held = accessLines(o, now);
  const admit = admitLine(o);
  const pill = directionPill(o);
  const systemTitle =
    o.action?.id === 'undo'
      ? 'Undone'
      : held
        ? held.title
        : ok
          ? o.action?.kind === 'check_in'
            ? o.checkIn?.direction === 'out'
              ? 'Checked out'
              : SCAN_COPY.verdict.checkedIn
            : (o.action?.label ?? 'Done')
          : line
            ? line.headline
            : 'Choose an action';
  const custom =
    ok &&
    Boolean(d?.header.title) &&
    o.action?.id !== 'undo' &&
    o.checkIn?.direction !== 'out' &&
    pill !== 'out';
  // After Check in more the word counts them: Checked in 3 more.
  const grouped = ok && Boolean(o.group) && density === 'glance' && !held && line;
  const title = noExit
    ? 'Check-out not allowed'
    : noReentry
      ? 'No re-entry'
      : grouped
        ? grouped.headline
        : systemTitle;
  // The verdict word is always the headline; a template's own line sits under it.
  const glance = density === 'glance' && !ready;
  const nameInBand = custom && !glance && Boolean(d) && d?.header.title === d?.identity.holder;
  const customLine =
    custom && !noExit && !noReentry && !(glance && d?.header.title === d?.identity.holder)
      ? d?.header.title
      : null;
  const CustomGlyph = ok && !glance && d?.header.icon ? scanIcon(d.header.icon) : null;
  const layout: 'custom' | 'row' | 'stack' =
    custom && !glance ? 'custom' : shown === 'ok' || shown === 'heads_up' ? 'row' : 'stack';
  const denied = isDenied(o, now);
  // A saved read says what is true: the server has not confirmed it yet.
  const notes =
    glance && o.kind === 'queued'
      ? [SCAN_HANDHELD_COPY.queue.notConfirmedNote]
      : outcomeNotes(o, d, eventNote, denied);
  return {
    d,
    ok,
    chip,
    shown,
    ready,
    noExit,
    noReentry,
    line,
    held,
    admit,
    pill,
    title,
    glance,
    nameInBand,
    customLine,
    CustomGlyph,
    layout,
    denied,
    notes,
  };
}
