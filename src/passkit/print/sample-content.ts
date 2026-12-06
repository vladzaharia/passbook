/**
 * The product's sample content for a print: what the designer preview, the design picker and the
 * dev render tool all lay out. Pure and clock-free: every date is a fixed instant, and the validity
 * dates fall after `SAMPLE_NOW`. The worst-case variant is `worstContent(SAMPLE_FIELD_KEYS)`.
 */
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { DEMO_QUAD_CODE } from '../../shared/quad-code.ts';
import type { LayoutContent } from './layout-types.ts';
import { ROLES } from './roles.ts';

/** A made-up 27 character print code: the preview carries no real credential. */
export const SAMPLE_CODE = DEMO_PRINT_CODE;
/** The QuadCode the preview types; the symbol carries `SAMPLE_CODE`. */
export const SAMPLE_QUAD = DEMO_QUAD_CODE;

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
  room: 'Hall B',
  section: 'Floor',
  row: 'F',
  seat: '12',
  directions: 'Enter by the east gate, then follow the lanterns to Hall B.',
  plate: 'ABC 123',
  offer: 'Two for one',
  offerNote: 'Weekdays before 6 pm',
  heroName: 'Alex Morgan',
  permitZone: 'Zone 4',
  mrz: 'P<NZLMORGAN<<ALEX<<<<<<<<<<<<<<<<<<<<<<<<<<<',
  orgSite: 'harbourlights.example',
  zone: 'Backstage',
  'info.gate': 'Gate 3',
  'info.zone': 'Backstage',
  'info.host': 'Sam Rivera',
  'info.company': 'Harbour Lights Ltd',
  'info.number': '0042',
  'info.party': '4',
  'info.reward': 'Free coffee',
  'info.goTo': 'Main hall',
  'info.from': 'Wellington',
  'info.fromCity': 'WLG',
  'info.fromFull': 'Wellington Harbour',
  'info.to': 'Picton',
  'info.toCity': 'PCN',
  'info.toFull': 'Picton Marina',
  'info.vehicle': 'Ferry 2',
  'info.vehicleLabel': 'Vessel',
  'info.pack': 'Pack B',
  'info.gateLabel': 'Gate',
  'info.boards': 'Sat 14 Mar, 7:30 pm',
  'info.boardsLabel': 'Boards',
  'info.group': 'Group 2',
  'info.arrives': 'Sat 14 Mar, 10:45 pm',
  'info.arrivesZone': 'NZDT',
  'info.with': 'Jamie Lee',
  'info.nights': '2',
  'info.included': 'Dinner and breakfast',
  'info.team': 'Front of house',
  'info.credential': 'Crew',
  'info.issued': 'Sun 1 Mar 2026',
  'info.goal': '10 visits',
  'info.typeLabel': 'Ticket type',
  'info.venueLabel': 'Venue',
};
/** The sample's terms on paper: a ticket or page, not a card. */
const PAPER_TERMS = 'Valid for one entry. No re-entry after 9 pm. Keep this ticket flat and dry.';
const TIME: Record<string, string> = {
  start: 'Sat 14 Mar, 8:00 pm',
  end: 'Sat 14 Mar, 11:00 pm',
  doors: 'Doors 7:00 pm',
  validFrom: 'Sun 1 Mar 2026',
  validUntil: 'Thu 31 Dec 2026',
  issued: 'Sun 1 Mar 2026',
};
/** Each list role has its own sample, so two lists never read alike under different headings. */
const LISTS: Record<string, string[]> = {
  facts: ['Door 3', 'Row F', 'Seat 12'],
  items: ['Wristband', 'Programme', 'Drink token'],
  bring: ['Photo ID', 'This ticket, printed or on a phone', 'A warm layer'],
  help: [
    'Ask any crew member in a blue vest',
    'Lost ticket: visit the box office',
    'Call 021 555 0142',
  ],
  extras: ['Member HL-48213', 'Annual plan', 'All areas'],
  sessions: ['Doors 7:00 pm', 'Support act 7:45 pm', 'Headline 8:30 pm'],
  stops: ['Central Station', 'Pier 4', 'Harbour Way'],
  sponsors: ['Pier Coffee', 'Lantern Audio', 'Wellington Ferries'],
};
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
export function sampleContent(stock: 'card' | 'paper' = 'card'): LayoutContent {
  const roles: Record<string, string | string[]> = {};
  for (const [role, kind] of Object.entries(ROLES)) {
    if (kind === 'text') roles[role] = TEXT[role] ?? 'Sample';
    else if (kind === 'time') roles[role] = TIME[role] ?? 'Sat 14 Mar, 8:00 pm';
    else if (kind === 'list') roles[role] = LISTS[role] ?? LISTS.facts ?? [];
  }
  if (stock === 'paper') roles.terms = PAPER_TERMS;
  return {
    roles,
    fields: SAMPLE_FIELDS,
    extras: [
      { label: 'Member', text: 'HL-48213' },
      { label: 'Plan', text: 'Annual' },
      { label: 'Access', text: 'All areas' },
    ],
    brand: 'Harbour Lights',
    times: TIMES,
    zone: 'America/Los_Angeles',
  };
}
