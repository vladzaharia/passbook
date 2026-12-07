import type { TrainingRole } from '../contracts/scan-practice.ts';
import type { RuleId } from '../staff-training/rule.ts';
import type {
  DeciderId,
  GuideSituationId,
  PocketRowId,
  ROLE_CARD_ROW_IDS,
} from '../staff-training/situations.ts';
import { SCAN_COPY, SCAN_REASON_COPY } from './scan.ts';

type Line = { title: string; body: string };

/** Scanner pocket card back rows (spec §4.5). `{rule}`, `{mode}`, `{call}` and `{houseRule}` come from the session. */
export const POCKET_ROW_COPY: Record<PocketRowId, Line> = {
  no_phone: { title: 'No phone', body: 'Look up by name. Check ID.' },
  email_no_code: { title: 'Email, no code', body: 'Ask them to tap Open your pass.' },
  wont_scan: { title: "Won't scan", body: 'Screen brighter, tilt. Then Look up.' },
  back_again: { title: 'Back again', body: '{rule}' },
  too_early: { title: 'Too early', body: '{call}' },
  wrong_day: { title: 'Wrong day', body: '{call}' },
  group: { title: 'Group', body: 'Scan one. Check in who is here.' },
  photo_not_them: { title: 'Photo not them', body: 'Undo. Ask a manager.' },
  screenshot: { title: 'Screenshot', body: 'Already in means a second person.' },
  offline: { title: 'Offline', body: '{mode}' },
  printed_ticket: { title: 'Printed ticket', body: 'Scan the code. Reprinted: check ID.' },
  full: { title: 'Full', body: 'Hold the line. Tell the manager.' },
  needs_manager: { title: SCAN_REASON_COPY.needs_approval.headline, body: 'Ask. Keep scanning.' },
  guest: { title: 'Guest', body: 'Ended: send to the desk.' },
  tag: { title: 'Tag', body: 'Hold it flat. Lost: keep it.' },
  balance: { title: 'Balance', body: 'Read the line.' },
  pickup: { title: 'Pickup', body: 'Check ID.' },
  id_first: { title: 'ID first', body: '{houseRule}' },
  old_code: {
    title: SCAN_REASON_COPY.rolling_static.headline,
    body: SCAN_REASON_COPY.rolling_static.sub,
  },
};

type RoleCardId = (typeof ROLE_CARD_ROW_IDS)[Exclude<TrainingRole, 'scanner'>][number];

/** Desk, Lobby and Manager pocket card back rows. */
export const ROLE_CARD_COPY: Record<RoleCardId, Line> = {
  no_phone: { title: 'No phone', body: 'Type their name or email.' },
  family: { title: 'Family', body: 'Check in family · {n}.' },
  wrong_person: { title: 'Wrong person', body: 'Undo.' },
  undo: { title: 'Undo', body: 'Reverses your last check-in.' },
  whos_in: { title: "Who's in", body: 'The room right now.' },
  mark_out: { title: 'Mark out', body: "Pick them in Who's in." },
  kiosk_sent: { title: 'Lobby sent them', body: 'Scan their pass here.' },
  needs_manager: {
    title: SCAN_REASON_COPY.needs_approval.headline,
    body: `Get a Greenlight: ${SCAN_COPY.actions.askManager} or ${SCAN_COPY.actions.managerPin}.`,
  },
  open: { title: 'Open', body: 'Online. Hold up your pass showing. Guided Access on.' },
  close: { title: 'Close', body: 'Pause on the device page. Do not revoke.' },
  lost_tablet: { title: 'Lost tablet', body: 'Tell an admin.' },
  far_away: { title: 'Far from the door', body: 'They keep scanning. You come.' },
  asked_pin: { title: 'Asked for your PIN', body: 'Never. Come to the device.' },
  voided_paid: { title: 'Voided, “but I paid”', body: 'Issue a new pass in the Console.' },
  full: { title: 'Full means full', body: 'Nobody.' },
  too_late: { title: 'Too late to undo', body: 'An admin can fix it.' },
  before_doors: { title: 'Before doors', body: 'Run the briefing. Sign off.' },
};

/** The action line under each rule row, by role (spec §4.5). The Scanner's is `RULE_COPY`. */
export const ROLE_RULE_COPY: Record<Exclude<TrainingRole, 'scanner'>, Record<RuleId, string>> = {
  desk: {
    in: 'Let them in.',
    decide: 'Read the line. Let in, pick why, or leave it.',
    no: 'No entry. Mark it Seen.',
    hold: 'Hold them and scan again.',
  },
  kiosk: {
    in: 'Hi, {name}. Nothing to do.',
    decide: 'Please see the desk. Scan their pass on your device.',
    no: 'Please see the desk. Your device says why.',
    hold: 'Back soon, Offline or Waiting for connection. Check them in on your device.',
  },
  manager: {
    in: 'Nothing to do.',
    decide: 'Read what you approve. Approve with your PIN, or say no.',
    no: 'Final for you too.',
    hold: 'Nobody goes in until it is checked.',
  },
};

export const ROLE_CARD_FOOT: Record<TrainingRole, string> = {
  scanner: 'Undo · {n} min · this device',
  desk: 'Undo · ⌘Z',
  kiosk: 'Still there? It goes home by itself.',
  manager: 'Your PIN is yours. Never say it.',
};

export const ROLE_NAME: Record<TrainingRole, string> = {
  scanner: 'Scanner',
  desk: 'Desk',
  kiosk: 'Lobby',
  manager: 'Manager',
};

/** Door guide page 2 (spec §4.3). */
export const GUIDE_SITUATION_COPY: Record<GuideSituationId, Line> = {
  no_phone: { title: 'No phone', body: 'Look up by name. Check ID.' },
  email_no_code: { title: 'Email, no code', body: 'Ask them to tap Open your pass.' },
  wont_scan: { title: "Won't scan", body: 'Screen brighter, tilt. Then Look up.' },
  wrong_person: { title: "Someone else's pass", body: 'Read the name. Undo, then Look up.' },
  cracked_screen: { title: 'Cracked screen', body: 'Try the pass page. Or Look up.' },
  child: { title: 'Child', body: 'Check the pass they hold. Look up by name.' },
  other_org: {
    title: "Another organisation's pass",
    body: 'Not accepted here. Send them to the desk.',
  },
  voided: { title: 'Voided, “but I paid”', body: 'No entry. The desk can help.' },
  wrong_door: { title: 'Wrong door', body: 'Send them on. Say which door.' },
  lost_tag: { title: 'Lost tag', body: 'Keep it. Call security.' },
};

export const DECIDER_COPY: Record<DeciderId, string> = {
  door: "The door decides yellow within the door's rules.",
  desk: 'The desk adds Let in with a reason.',
  manager: 'A manager gives the Greenlight.',
  red: 'Red is final for everyone.',
  grey: 'Grey lets nobody in.',
};
