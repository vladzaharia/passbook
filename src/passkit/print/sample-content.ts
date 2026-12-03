/**
 * The product's sample content for a print: what the designer preview, the design picker and the
 * dev render tool all lay out. Pure and clock-free: every date is a fixed instant, and the validity
 * dates fall after `SAMPLE_NOW`. The worst-case variant is `worstContent(SAMPLE_FIELD_KEYS)`.
 */
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import type { LayoutContent } from './layout-types.ts';
import { ROLES } from './roles.ts';

/** A made-up 27 character print code: the preview carries no real credential. */
export const SAMPLE_CODE = DEMO_PRINT_CODE;

/** The fixed "today" of every sample: 1 Mar 2026, noon Pacific. */
export const SAMPLE_NOW = Date.parse('2026-03-01T20:00:00Z');

const TEXT: Record<string, string> = {
  brand: 'Harbour Lights',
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
  validFrom: 'Sun 1 Mar 2026',
  validUntil: 'Thu 31 Dec 2026',
  issued: 'Sun 1 Mar 2026',
};
const LIST = ['Door 3', 'Row F', 'Seat 12'];
/** 14 Mar 2026, 7 to 11 pm Pacific: what a gauge draws in a preview; validity runs to the end of the year. */
const TIMES = {
  doors: Date.parse('2026-03-15T02:00:00Z'),
  start: Date.parse('2026-03-15T03:00:00Z'),
  end: Date.parse('2026-03-15T06:00:00Z'),
  validFrom: Date.parse('2026-03-01T20:00:00Z'),
  validUntil: Date.parse('2027-01-01T07:00:00Z'),
};

/** The pass field keys the baseline parts bind (`{{fields.<key>}}`), with a sample value each. */
export const SAMPLE_FIELDS: Readonly<Record<string, string>> = {
  company: 'Harbour Lights Ltd',
  zone: 'Backstage',
  host: 'Sam Rivera',
  contact: 'ops@harbourlights.example',
  gate: 'Gate 3',
  number: '0042',
  offer: 'Two for one',
  party: '4',
  plate: 'ABC 123',
  reward: 'Free coffee',
};
export const SAMPLE_FIELD_KEYS: readonly string[] = Object.keys(SAMPLE_FIELDS);

/** Sample strings for every role that takes plain text, a time or a list; the rest stay empty. */
export function sampleContent(): LayoutContent {
  const roles: Record<string, string | string[]> = {};
  for (const [role, kind] of Object.entries(ROLES)) {
    if (kind === 'text') roles[role] = TEXT[role] ?? 'Sample';
    else if (kind === 'time') roles[role] = TIME[role] ?? 'Sat 14 Mar, 8:00 pm';
    else if (kind === 'list') roles[role] = LIST;
  }
  return {
    roles,
    fields: SAMPLE_FIELDS,
    extras: [
      { label: 'Member', text: 'Alex Morgan' },
      { label: 'Plan', text: 'Annual' },
      { label: 'Access', text: 'All areas' },
    ],
    brand: 'Harbour Lights',
    times: TIMES,
    zone: 'America/Los_Angeles',
  };
}
