/** Look up on the Operator, for the visual gallery (`?surface=operator&case=identify-...`). */
import type { IdentifyRecord } from '../../shared/contracts/scan-identify.ts';
import { states } from './machine/fixtures.test-support.ts';
import type { IdentifyResult, IdentifyState } from './machine/identify-state.ts';
import type { MachineState } from './machine/internal.ts';
import { GALLERY_NOW } from './visual-operator-record.ts';

export const IDENTIFY_CASES = [
  'identify-record',
  'identify-desk',
  'identify-note',
  'identify-notfound',
  'identify-refused',
  'identify-offline',
  'identify-failed',
] as const;
export type IdentifyCase = (typeof IDENTIFY_CASES)[number];

const ID = '01900000-0000-7000-8000-0000000005';
const MIN = 60_000;
const record: IdentifyRecord = {
  holder: { title: 'Maya Okafor', subtitle: 'Member', photoUrl: null, display: null },
  passes: [
    {
      passId: `${ID}01`,
      title: 'Annual membership',
      status: 'active',
      validity: { from: GALLERY_NOW - 120 * 86_400_000, until: GALLERY_NOW + 245 * 86_400_000 },
      inNow: null,
      actions: [{ id: 'check_in', label: 'Check in now', allowed: true }],
    },
  ],
  recent: [
    {
      scanId: `${ID}11`,
      at: GALLERY_NOW - 26 * 60 * MIN,
      actionLabel: 'In',
      outcome: 'ok',
      scannerName: 'Turnstile A',
    },
    {
      scanId: `${ID}12`,
      at: GALLERY_NOW - 50 * 60 * MIN,
      actionLabel: 'Out',
      outcome: 'ok',
      scannerName: 'Turnstile A',
    },
  ],
  notes: {
    items: [
      {
        id: `${ID}21`,
        at: GALLERY_NOW - 3 * 86_400_000,
        body: 'Prefers the side door. Knee brace.',
        by: 'Jo K.',
        own: false,
        edited: false,
      },
    ],
    total: 1,
  },
};

const result = (over: Partial<IdentifyResult>): IdentifyResult =>
  ({ id: `${ID}31`, at: GALLERY_NOW, outcome: 'identified', record, ...over }) as IdentifyResult;
const input = { method: 'manual', passId: `${ID}01` } as never;

const viewOf = (scenario: IdentifyCase): IdentifyState['view'] => {
  const since = GALLERY_NOW;
  switch (scenario) {
    case 'identify-notfound':
      return {
        s: 'record',
        key: 'k',
        input,
        since,
        result: result({ outcome: 'not_found', record: undefined }),
      };
    case 'identify-refused':
      return {
        s: 'record',
        key: 'k',
        input,
        since,
        result: result({ outcome: 'refused', reason: 'voided', record: undefined }),
      };
    case 'identify-offline':
      return {
        s: 'offline',
        input,
        since,
        look: { listed: true, status: 'active', state: null, listAt: GALLERY_NOW - 9 * MIN },
      };
    case 'identify-failed':
      return { s: 'failed', input, since, reason: 'network' as never };
    default:
      return { s: 'record', key: 'k', input, since, result: result({}) };
  }
};

/** A ready machine already in Look up with the case's answer open. */
export function identifyState(scenario: string): MachineState | null {
  if (!(IDENTIFY_CASES as readonly string[]).includes(scenario)) return null;
  const c = scenario as IdentifyCase;
  return {
    ...states.ready(),
    online: c !== 'identify-offline',
    // The desk has no camera, no reader and no linked Scanner: look up works from search and a typed code.
    ...(c === 'identify-desk' ? { camera: 'disabled' } : {}),
    identify: {
      mode: 'identify',
      access: { allowed: true, start: 'identify' },
      view: viewOf(c),
      dropped: false,
    },
  } as MachineState;
}

/** The one tap a case needs after it has drawn. */
export function identifyLater(scenario: string, later: (fn: () => void, ms: number) => unknown) {
  if (scenario === 'identify-note')
    later(() => document.querySelector<HTMLElement>('[data-testid="look-add-note"]')?.click(), 400);
}

/** The machine each operator case starts from. */
export function galleryState(
  scenario: string,
  recordState: (scenario: string) => MachineState | null | undefined,
): MachineState {
  if (scenario === 'blurred') return { ...states.ready(), focused: false };
  return (
    identifyState(scenario) ??
    recordState(scenario) ??
    (scenario === 'offline' ? { ...states.ready(), online: false } : states.ready())
  );
}
