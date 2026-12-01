import type { LayoutContent } from '../../../passkit/print/layout-types.ts';
import { ROLES } from '../../../passkit/print/roles.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';

/** A made-up 27 character print code: the preview carries no real credential. */
export const SAMPLE_CODE = DEMO_PRINT_CODE;

const TEXT: Record<string, string> = {
  title: 'Harbour Lights: Night Two',
  kicker: 'Live at the pier',
  venue: 'Pier 4, Wellington',
  address: '4 Harbour Way',
  holder: 'Alex Morgan',
  type: 'General admission',
  terms: 'Valid for one entry. No re-entry after 9 pm. Keep this card dry.',
  noun: 'Ticket',
};
const TIME: Record<string, string> = {
  start: 'Sat 14 Mar, 8:00 pm',
  end: 'Sat 14 Mar, 11:00 pm',
  doors: 'Doors 7:00 pm',
};
const LIST = ['Door 3', 'Row F', 'Seat 12'];
/** 14 Mar 2026, 7 to 11 pm Pacific: what a gauge draws in a preview. */
const TIMES = {
  doors: Date.parse('2026-03-15T02:00:00Z'),
  start: Date.parse('2026-03-15T03:00:00Z'),
  end: Date.parse('2026-03-15T06:00:00Z'),
};

/** Sample strings for every role that takes plain text, a time or a list; the rest stay empty. */
export function sampleContent(): LayoutContent {
  const roles: Record<string, string | string[]> = {};
  for (const [role, kind] of Object.entries(ROLES)) {
    if (kind === 'text') roles[role] = TEXT[role] ?? 'Sample';
    else if (kind === 'time') roles[role] = TIME[role] ?? 'Sat 14 Mar, 8:00 pm';
    else if (kind === 'list') roles[role] = LIST;
  }
  return { roles, brand: 'Harbour Lights', times: TIMES, zone: 'America/Los_Angeles' };
}
