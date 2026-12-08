import {
  LIVECODE_CASE_BY_PERSONA,
  LIVECODE_PERSONA_IDS,
  type LiveCodePersonaId,
} from '../staff-training/livecode-cases.ts';
import type { PersonaId } from '../staff-training/personas.ts';
import type { RuleId } from '../staff-training/rule.ts';
import { LIVE_CODE_COPY } from './live-code.ts';
import { SCAN_REASON_COPY, type ScanLine } from './scan.ts';

/** Staff training words (spec §1 to §4, §7). Verdict headlines and lines are the app's own: read `SCAN_REASON_COPY` by reason key. */

/** Title of the printed Rehearsal Guide when the org sets none. */
export const REHEARSAL_DEFAULT_TITLE = 'Rehearsal Guide';

export * from './scan-practice-cards.ts';
export * from './scan-practice-modules.ts';
export * from './scan-practice-presets.ts';
export * from './scan-practice-steps.ts';
export * from './scan-practice-steps-b.ts';

/** The decision rule, one for every piece (spec §2.1). */
export const RULE_COPY: Record<RuleId, { heading: string; action: string; unsure: string | null }> =
  {
    in: { heading: 'Green · In', action: 'Let them in.', unsure: null },
    decide: {
      heading: 'Yellow · You decide',
      action: 'Read the line. Check. You decide.',
      unsure: 'Not sure? Ask a manager.',
    },
    no: {
      heading: 'Red · No entry',
      action: 'No entry. Not even a manager.',
      unsure: 'Not found? Look up.',
    },
    hold: {
      heading: 'Grey · Not checked',
      action: 'Hold them and scan again.',
      unsure: 'Still grey? Tell a manager.',
    },
  };

/** The line above the rule on the cover and the finish card. */
export const RULE_READ_LINE = 'Read the second line. It tells you what to do.';

/** What each button records (spec §2.2). */
export const BUTTON_COPY = {
  let_in: 'Let in: recorded under your name.',
  done: 'Done: they are not let in.',
  undo: 'Undo: {n} minutes, this device.',
  ask_manager: 'Ask, and keep scanning.',
  manager_pin: 'Approved by {name}.',
  seen: 'Red has no Let in. Mark it Seen.',
} as const;

/** The guest sentences printed on the Door guide (spec §2.4). */
export const GUEST_SENTENCES = {
  red: "I can't let you in on this pass. The desk can help.",
  grey: 'One moment, the scanner is offline.',
  waiting: 'A manager is on the way. Please wait here.',
} as const;

/** The coach and the practice offer (spec §3.2). */
export const COACH_COPY = {
  round: 'Practice round',
  start: 'Start practice',
  notNow: 'Not now',
  noPrintout: 'No printout',
  done: 'Practice done',
  pocketCard: 'Your pocket card has the rule.',
  startScanning: 'Start scanning',
  continuePractice: 'Continue practice',
  next: 'Next',
  replay: 'Replay',
  stepOf: 'Step {n} of {total}',
  yourTurnLeft: 'Your turn · {n} left',
  needsTestScanner: 'Practice needs a test scanner.',
  practiceFirst: 'Practice first. Ask a manager for a test scanner.',
} as const;

export const ROUND_COPY = {
  scanner: { name: 'Practice round', unit: 'steps', minutes: 5 },
  desk: { name: 'Desk practice', unit: 'chapters', minutes: 10 },
  approval: { name: 'Greenlight practice', unit: 'steps', minutes: 4 },
  kiosk: { name: 'Opening the Lobby screen', unit: 'steps', minutes: 6 },
} as const;

export const CHAPTER_COPY = {
  ins_outs: 'Ins and outs',
  groups: 'Groups',
  offline: 'Offline',
} as const;

/** The kit's furniture words (spec §4.1 to §4.6). */
export const KIT_COPY = {
  eyebrow: 'Door guide',
  weAccept: 'We accept',
  fourColours: 'The four colours',
  thisDoor: 'This door',
  tonightsCalls: "Tonight's calls",
  whoToAsk: 'Who to ask',
  managerTonight: 'Manager tonight',
  secondManager: 'Second manager',
  reachBy: 'Reach by',
  houseRules: 'House rules',
  contacts: 'Contacts',
  pinLabel: 'Test only',
  practicePack: 'Practice pack',
  pocketCard: 'Pocket card',
  kioskCard: 'Lobby screen card',
  kioskHeading: 'What the Lobby screen says',
  situations: 'Situations',
} as const;

export const SIGN_OFF_COPY = {
  practised: 'Practised',
  signedOff: 'Signed off',
  signOff: 'Sign off',
} as const;

/** Persona display names (spec §1.5); the P4 code has none. */
export const PERSONA_COPY: Record<PersonaId, string> = {
  p1: 'Taylor Practice',
  p2: 'Jordan Practice',
  p3: 'Riley Practice',
  p4: 'Not a pass',
  p5: 'Park family',
  p6: 'Casey Practice',
  p7: 'Lee Practice',
  p8: 'Quinn Practice',
  p9: 'Avery Practice',
  p10: 'Kai Practice',
  lc_verified: 'Skyler Practice',
  lc_old: 'Blair Practice',
  lc_static: 'Reese Practice',
  lc_kind: 'Jules Practice',
  drew: 'Drew Practice',
  morgan: 'Morgan Practice',
  sam: 'Sam Practice',
  mgr_badge: 'Manager badge',
};

/** The briefing script: the trainer reads these in order (spec §4.4). */
export const BRIEFING_SCRIPT = {
  open: 'Four colours. Read the second line. It tells you what to do.',
  rule: 'Green: let them in. Yellow: you decide. Red: no entry. Grey: scan again.',
  practice: 'Everyone does the practice round before the doors open.',
  close: 'Ask a manager when you are not sure.',
} as const;

/**
 * The LiveCode cases: each refusal reads the app's own line for its reason, so the answer (ask for the live
 * pass, then scan again) is the one the scanner shows. The admitting case reads the LiveCode pill.
 */
export const LIVECODE_CASE_COPY = Object.fromEntries(
  LIVECODE_PERSONA_IDS.map((id) => {
    const reason = LIVECODE_CASE_BY_PERSONA[id].reason;
    return [id, reason ? SCAN_REASON_COPY[reason] : { headline: LIVE_CODE_COPY.verified, sub: '' }];
  }),
) as Record<LiveCodePersonaId, ScanLine>;
