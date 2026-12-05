import { SessionHoursSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { parseJsonValue } from '../../platform/json-column.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { clock } from './staff-kit-session.ts';

const KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Runs of consecutive days as "Mon to Wed, Fri"; two days read "Mon, Tue". */
function dayList(idx: readonly number[]): string {
  const runs: number[][] = [];
  for (const i of idx) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else runs.push([i]);
  }
  return runs
    .map((r) => {
      const first = CARD_COPY.days[r[0] ?? 0];
      const last = CARD_COPY.days[r[r.length - 1] ?? 0];
      if (r.length === 1) return first;
      return r.length === 2 ? `${first}, ${last}` : `${first} to ${last}`;
    })
    .join(', ');
}

/** A week of opening hours as one line per run of days with the same spans; empty when none are set. */
export function weekLines(raw: string | null): string[] {
  if (!raw) return [];
  const parsed = SessionHoursSchema.safeParse(parseJsonValue(raw, 'scanning_sessions.hours'));
  if (!parsed.success) return [];
  const bySpans = new Map<string, number[]>();
  for (const [i, key] of KEYS.entries()) {
    const spans = parsed.data[key];
    if (!spans || spans.length === 0) continue;
    const text = spans.map((s) => `${clock(s.slice(0, 5))} to ${clock(s.slice(6))}`).join(', ');
    bySpans.set(text, [...(bySpans.get(text) ?? []), i]);
  }
  return [...bySpans].map(([text, idx]) => `${dayList(idx)}: ${text}`);
}
