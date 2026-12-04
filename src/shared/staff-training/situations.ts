import type { TrainingModuleId, TrainingRole } from '../contracts/scan-practice.ts';

/** The icon names staff training draws (§5.3). Custom names come from the pictogram registry; the rest are lucide. */
export const TRAINING_ICONS = {
  verdict: ['verdict-in', 'verdict-decide', 'verdict-no', 'verdict-hold', 'verdict-checking'],
  action: [
    'scan-line',
    'pointer',
    'smartphone-nfc',
    'search',
    'user-round-search',
    'hash',
    'shield-user',
    'rectangle-ellipsis',
    'shield-check',
    'undo-2',
    'log-in',
    'log-out',
    'users-round',
    'sun',
    'volume-2',
    'flask-conical',
    'graduation-cap',
    'pause',
    'door-open',
    'scan-tilt',
    'open-pass',
    'wallet-cards',
    'activity',
    'monitor',
    'clock',
    'lock',
    'hand',
  ],
  form: ['wallet', 'mail', 'email-no-code', 'pass-page', 'card', 'paper', 'id-card-lanyard', 'tag'],
  situation: [
    'dead-phone',
    'cracked-screen',
    'screenshot',
    'someone-elses-pass',
    'group-one-pass',
    'group-separate',
    'child',
    're-entry',
    'other-org-pass',
    'voided',
    'no-manager',
    'full-room',
    'lost-tag',
    'calendar-x',
    'calendar-clock',
    'signpost',
    'cloud-off',
    'cloud-sync',
    'siren',
  ],
  place: ['kiosk', 'desk', 'map-pin'],
  marker: [
    'dumbbell',
    'ticket',
    'tent',
    'martini',
    'presentation',
    'ferris-wheel',
    'building-2',
    'school',
    'user-round-plus',
    'store',
  ],
} as const;

export const ALL_TRAINING_ICONS: readonly string[] = Object.values(TRAINING_ICONS).flat();

export const POCKET_ROW_IDS = [
  'no_phone',
  'email_no_code',
  'wont_scan',
  'back_again',
  'too_early',
  'wrong_day',
  'group',
  'photo_not_them',
  'screenshot',
  'offline',
  'printed_ticket',
  'full',
  'needs_manager',
  'guest',
  'tag',
  'balance',
  'pickup',
  'id_first',
] as const;
export type PocketRowId = (typeof POCKET_ROW_IDS)[number];

/** A Scanner pocket card back row: the module it belongs to (or `core`) and its situation icon. */
export const POCKET_ROWS: Record<PocketRowId, { module: TrainingModuleId | 'core'; icon: string }> =
  {
    no_phone: { module: 'core', icon: 'dead-phone' },
    email_no_code: { module: 'core', icon: 'email-no-code' },
    wont_scan: { module: 'core', icon: 'scan-tilt' },
    back_again: { module: 'ins_outs', icon: 're-entry' },
    too_early: { module: 'wrong_door', icon: 'calendar-clock' },
    wrong_day: { module: 'wrong_door', icon: 'calendar-x' },
    group: { module: 'groups', icon: 'group-one-pass' },
    photo_not_them: { module: 'photo_name', icon: 'someone-elses-pass' },
    screenshot: { module: 'screenshots', icon: 'screenshot' },
    offline: { module: 'offline', icon: 'cloud-off' },
    printed_ticket: { module: 'printed', icon: 'card' },
    full: { module: 'capacity', icon: 'full-room' },
    needs_manager: { module: 'approval', icon: 'shield-user' },
    guest: { module: 'visitors', icon: 'desk' },
    tag: { module: 'tags', icon: 'lost-tag' },
    balance: { module: 'counter', icon: 'hash' },
    pickup: { module: 'pickup', icon: 'user-round-search' },
    id_first: { module: 'house_rules', icon: 'id-card-lanyard' },
  };

/** The first core rows, used when a preset's row belongs to a module that is off. */
export const CORE_POCKET_ROWS: readonly PocketRowId[] = ['no_phone', 'email_no_code', 'wont_scan'];

export const ROLE_CARD_ROW_IDS = {
  desk: [
    'no_phone',
    'family',
    'wrong_person',
    'undo',
    'whos_in',
    'mark_out',
    'kiosk_sent',
    'needs_manager',
  ],
  kiosk: ['open', 'close', 'lost_tablet'],
  manager: ['far_away', 'asked_pin', 'voided_paid', 'full', 'too_late', 'before_doors'],
} as const satisfies Partial<Record<TrainingRole, readonly string[]>>;

/** Icons of the Desk, Kiosk and Manager pocket card back rows. */
export const ROLE_CARD_ROW_ICONS: Record<string, string> = {
  no_phone: 'dead-phone',
  family: 'users-round',
  wrong_person: 'someone-elses-pass',
  undo: 'undo-2',
  whos_in: 'activity',
  mark_out: 'log-out',
  kiosk_sent: 'kiosk',
  needs_manager: 'shield-user',
  open: 'kiosk',
  close: 'pause',
  lost_tablet: 'lost-tag',
  far_away: 'no-manager',
  asked_pin: 'rectangle-ellipsis',
  voided_paid: 'voided',
  full: 'full-room',
  too_late: 'undo-2',
  before_doors: 'clock',
};

/** The situations on Door guide page 2, in their default order, by id (words in the copy). */
export const GUIDE_SITUATION_IDS = [
  'no_phone',
  'email_no_code',
  'wont_scan',
  'wrong_person',
  'cracked_screen',
  'child',
  'other_org',
  'voided',
  'wrong_door',
  'lost_tag',
] as const;
export type GuideSituationId = (typeof GUIDE_SITUATION_IDS)[number];

export const GUIDE_SITUATION_ICONS: Record<GuideSituationId, string> = {
  no_phone: 'dead-phone',
  email_no_code: 'email-no-code',
  wont_scan: 'scan-tilt',
  wrong_person: 'someone-elses-pass',
  cracked_screen: 'cracked-screen',
  child: 'child',
  other_org: 'other-org-pass',
  voided: 'voided',
  wrong_door: 'signpost',
  lost_tag: 'lost-tag',
};

/** Who decides, in the Door guide's order. */
export const DECIDER_IDS = ['door', 'desk', 'manager', 'red', 'grey'] as const;
export type DeciderId = (typeof DECIDER_IDS)[number];

/** The guest sentences the Door guide prints (§2.4). */
export const GUEST_SENTENCE_IDS = ['red', 'grey', 'waiting'] as const;

/** Briefing questions a preset adds beyond its modules' own; words in the copy under the same id. */
export const BRIEFING_IDS = [
  'too_early',
  'photo_not_them',
  'guest_yesterday',
  'already_in_stepped_out',
  'voided_paid',
  'screenshot',
  'wrong_day',
  'network_down_queue',
  'full_queue',
  'voided_upset',
  'session_full',
  'name_no_phone',
  'early_for_slot',
  'family_bigger',
  'full',
  'visitor_no_host',
  'fire_alarm',
  'guest_ended',
  'tag_wont_read',
  'visitor_early',
  'guest_no_member',
  'no_visits_left',
  'not_enough_balance',
  'someone_else_collecting',
  'card_full',
  'already_in',
  'voided',
  'grey',
] as const;
export type BriefingId = (typeof BRIEFING_IDS)[number];
