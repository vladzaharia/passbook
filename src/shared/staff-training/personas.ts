import type { PracticeRound } from '../contracts/scan-practice.ts';
import { SCAN_BADGE_COPY } from '../copy/scan-badges.ts';
import { type VerdictRef, verdict } from './rule.ts';

/** The persona bible: one name, one behaviour, everywhere. Practice names never appear on a door piece. */
export const PERSONA_IDS = [
  'p1',
  'p2',
  'p3',
  'p4',
  'p5',
  'p6',
  'p7',
  'p8',
  'p9',
  'p10',
  'lc_verified',
  'lc_old',
  'lc_static',
  'lc_kind',
  'drew',
  'morgan',
  'sam',
  'mgr_badge',
] as const;
export type PersonaId = (typeof PERSONA_IDS)[number];

export type PersonaUse = PracticeRound | 'forms' | 'pack' | 'briefing';

export interface Persona {
  id: PersonaId;
  /** The code printed beside the practice code; `null` for a persona with no code of its own. */
  label: string | null;
  /** `null` for the code that is no pass. */
  name: string | null;
  /** The verdict a scan of this persona gives; `null` when the persona is not scanned. */
  verdict: VerdictRef | null;
  usedIn: readonly PersonaUse[];
  /** Set for a manager's badge: the scanner's `Badge read` line, then the approve sheet. It is no pass and has no verdict. */
  badgeRead?: string;
}

export const PRACTICE_MANAGER_PIN = '246 810';
export const PRACTICE_GUEST_EMAIL = 'morgan@example.com';

export const PERSONAS: Record<PersonaId, Persona> = {
  p1: {
    id: 'p1',
    label: 'P1',
    name: 'Taylor Practice',
    verdict: { tone: 'green', word: 'checkedIn' },
    usedIn: ['scanner', 'desk', 'forms'],
  },
  p2: {
    id: 'p2',
    label: 'P2',
    name: 'Jordan Practice',
    verdict: verdict('voided'),
    usedIn: ['scanner', 'desk', 'kiosk', 'pack'],
  },
  p3: {
    id: 'p3',
    label: 'P3',
    name: 'Riley Practice',
    verdict: verdict('not_yet_valid'),
    usedIn: ['scanner'],
  },
  p4: {
    id: 'p4',
    label: 'P4',
    name: null,
    verdict: verdict('not_found'),
    usedIn: ['scanner'],
  },
  p5: {
    id: 'p5',
    label: 'P5',
    name: 'Park family',
    verdict: { tone: 'green', word: 'checkedIn' },
    usedIn: ['scanner', 'desk'],
  },
  p6: {
    id: 'p6',
    label: 'P6',
    name: 'Casey Practice',
    verdict: verdict('needs_approval'),
    usedIn: ['scanner', 'approval'],
  },
  p7: {
    id: 'p7',
    label: 'P7',
    name: 'Lee Practice',
    verdict: verdict('check_required'),
    usedIn: ['scanner'],
  },
  p8: {
    id: 'p8',
    label: 'P8',
    name: 'Quinn Practice',
    verdict: verdict('expired'),
    usedIn: ['pack'],
  },
  p9: {
    id: 'p9',
    label: 'P9',
    name: 'Avery Practice',
    verdict: verdict('still_inside'),
    usedIn: ['desk'],
  },
  p10: {
    id: 'p10',
    label: 'P10',
    name: 'Kai Practice',
    verdict: verdict('guest_expired'),
    usedIn: ['scanner'],
  },
  lc_verified: {
    id: 'lc_verified',
    label: 'P11',
    name: 'Skyler Practice',
    verdict: { tone: 'green', word: 'checkedIn' },
    usedIn: ['scanner'],
  },
  lc_old: {
    id: 'lc_old',
    label: 'P12',
    name: 'Blair Practice',
    verdict: verdict('code_expired'),
    usedIn: ['scanner'],
  },
  lc_static: {
    id: 'lc_static',
    label: 'P13',
    name: 'Reese Practice',
    verdict: verdict('rolling_static'),
    usedIn: ['scanner'],
  },
  lc_kind: {
    id: 'lc_kind',
    label: 'P14',
    name: 'Jules Practice',
    verdict: verdict('code_not_accepted'),
    usedIn: ['scanner'],
  },
  drew: {
    id: 'drew',
    label: null,
    name: 'Drew Practice',
    verdict: { tone: 'green', word: 'checkedIn' },
    usedIn: ['desk', 'kiosk'],
  },
  morgan: {
    id: 'morgan',
    label: null,
    name: 'Morgan Practice',
    verdict: null,
    usedIn: ['kiosk'],
  },
  sam: {
    id: 'sam',
    label: null,
    name: 'Sam Practice',
    verdict: null,
    usedIn: ['scanner', 'approval', 'briefing'],
  },
  mgr_badge: {
    id: 'mgr_badge',
    label: null,
    name: 'Manager badge',
    verdict: null,
    usedIn: ['approval'],
    badgeRead: SCAN_BADGE_COPY.badgeRead,
  },
};
