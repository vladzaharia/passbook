/** The operator gallery's fixture rows and the fake API behind them. */
import type { ScanApi } from './api/scan-api.ts';
import { fixtureOutcome } from './machine/fixture-data.test-support.ts';
import { floorApi } from './visual-operator-floor.ts';
import { historyPage, NOTES } from './visual-operator-history.ts';
import { GALLERY_NOW, mara, PASS_VIEW } from './visual-operator-record.ts';

export const ID = '01900000-0000-7000-8000-000000000001';
export const NOW = GALLERY_NOW;
export const LINKED = [
  { id: `${ID}-a`, name: 'Turnstile A', role: 'scanner' as const, online: true },
  {
    id: `${ID}-b`,
    name: 'Pool gate',
    role: 'scanner' as const,
    online: false,
    lastScan: { verdict: 'refused' as const, reason: null, at: NOW - 2 * 60_000 },
  },
];
export const MIN = 60_000;
type Row = {
  name: string | null;
  tone: 'ok' | 'out' | 'no' | 'hu' | 'undone';
  where: string;
  reason?: string;
  min: number;
  staff?: string;
  pass?: number;
  method?: 'manual';
  undoable?: boolean;
  group?: number;
};
export const ROWS: Row[] = [
  { name: 'Maya Okafor', tone: 'ok', where: 'Front desk', min: 1, undoable: true },
  { name: 'Leo Park', tone: 'no', where: 'Front desk', reason: 'guest_visits_used', min: 3 },
  { name: 'Sam Rivera', tone: 'out', where: 'Turnstile A', min: 5 },
  { name: 'Tomás Herrera', tone: 'hu', where: 'Pool gate', reason: 'capacity_full', min: 6 },
  { name: 'Priya Natarajan', tone: 'ok', where: 'Front desk', min: 8, method: 'manual' },
  { name: 'Kwame Okafor', tone: 'ok', where: 'Front desk', min: 9, group: 2 },
  { name: null, tone: 'no', where: 'Turnstile A', reason: 'not_found', min: 11 },
  { name: 'Aiko Tanaka', tone: 'ok', where: 'Studio door', min: 12 },
  { name: 'Ben Ortiz', tone: 'undone', where: 'Front desk', min: 14 },
  { name: 'Elif Demir', tone: 'ok', where: 'Pool gate', min: 16 },
  { name: 'Jonas Weber', tone: 'ok', where: 'Front desk', min: 17, staff: 'Ana R.', pass: 90 },
  {
    name: 'Jonas Weber',
    tone: 'no',
    where: 'Front desk',
    reason: 'already_done',
    min: 19,
    pass: 90,
  },
];

const activity = (rows: Row[]) =>
  rows.map((r, i) => ({
    id: `01900000-0000-7000-8000-0000000001${i.toString().padStart(2, '0')}`,
    at: NOW - r.min * MIN,
    deviceId: LINKED.find((d) => d.name === r.where)?.id ?? ID,
    deviceName: r.where,
    passId: r.name
      ? `01900000-0000-7000-8000-0000000002${(r.pass ?? i).toString().padStart(2, '0')}`
      : null,
    title: r.name,
    outcome:
      r.tone === 'undone'
        ? ('undone' as const)
        : r.tone === 'ok' || r.tone === 'out'
          ? ('ok' as const)
          : r.tone === 'no'
            ? ('refused' as const)
            : ('heads_up' as const),
    direction:
      r.tone === 'out'
        ? ('out' as const)
        : r.tone === 'no' || r.tone === 'hu'
          ? null
          : ('in' as const),
    scanId: `01900000-0000-7000-8000-0000000003${i.toString().padStart(2, '0')}`,
    reason: (r.reason ?? null) as never,
    staff: r.staff ?? null,
    method: r.method ?? ('wedge' as const),
    undoable: Boolean(r.undoable),
    groupSize: r.group ?? null,
  }));

const PEOPLE = [
  ['Mara Lopez', 'Day pass', 'm•••@g•••.com', 'out', 17],
  ['Maya Okafor', 'Member', 'm•••@o•••.ng', 'in', 1],
  ['Marcus Bell', 'Member', 'm•••@b•••.co', null, null],
  ['Marta Nowak', 'Guest', 'm•••@w•••.pl', 'in', 40],
  ['Omar Haddad', 'Member', 'o•••@h•••.com', null, null],
  ['Tamara Stein', 'Member', 't•••@s•••.de', 'out', 87],
] as const;

export function apiFor(rows: Row[], scenario: string): ScanApi {
  return {
    ...floorApi(scenario),
    activity: async () => ({ items: activity(rows) }),
    lookup: async () => ({
      items: PEOPLE.map(([title, templateName, maskedEmail, doorState, min], i) => ({
        passId: `01900000-0000-7000-8000-0000000004${i.toString().padStart(2, '0')}`,
        title,
        subtitle: null,
        templateName,
        status: title === 'Omar Haddad' ? ('voided' as const) : ('active' as const),
        maskedEmail,
        photoUrl: null,
        doorState,
        lastScanAt: min ? NOW - min * MIN : null,
      })),
      more: false,
    }),
    resolve: async () =>
      fixtureOutcome('ready', 'choose', {
        card: {
          ...fixtureOutcome('ready').card,
          title: 'Mara Lopez',
          subtitle: '10-visit pack',
          display: mara(),
          passView: PASS_VIEW,
        } as never,
      }),
    history: async (_id: string, query: Parameters<ScanApi['history']>[1]) =>
      historyPage(scenario, query),
    notes: async () => ({ items: NOTES }),
    addNote: async (_id: string, body: { body: string }) => ({
      id: '01900000-0000-7000-8000-000000000899',
      at: NOW,
      body: body.body,
      by: 'Theo B.',
      own: true,
      edited: false,
    }),
    override: async () => fixtureOutcome('ok'),
    undo: async () => fixtureOutcome('ok'),
  } as unknown as ScanApi;
}
