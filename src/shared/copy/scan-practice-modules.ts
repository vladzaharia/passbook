import type { TrainingModuleId } from '../contracts/scan-practice.ts';
import type { SetupSignal } from '../staff-training/module-types.ts';
import type { ModuleGroupId } from '../staff-training/modules.ts';
import { LIVE_CODE_COPY } from './live-code.ts';
import { SCAN_REASON_COPY } from './scan.ts';
import { DEVICE_TYPE_COPY } from './scan-device-types.ts';

export interface ModuleCopy {
  name: string;
  /** The setup line in the Console, when it differs from the printed one. */
  consoleNeeds?: string;
  /** The name in the Console picker, when it differs from the printed one (staff copy says Greenlight). */
  consoleName?: string;
  /** Why the module is off when the session cannot support it: "Needs Groups in this session". */
  needs: string;
  /** Door guide page 2 row; `null` for a module with no row. */
  guide: { title: string; body: string } | null;
  /** The briefing question the module adds. */
  briefing: string;
}

/** Module words (spec §7.2). Verdict words come from `scan.ts`, never from here. */
export const MODULE_COPY: Record<TrainingModuleId, ModuleCopy> = {
  ins_outs: {
    name: 'Ins and outs',
    needs: 'Needs a door that tracks in and out',
    guide: { title: 'Back again', body: "This door's rule. Tap In or Tap Out." },
    briefing: 'Already in. “I just stepped out.”',
  },
  wrong_door: {
    name: 'Wrong door, day or time',
    needs: 'Needs an event, hours or several doors',
    guide: { title: 'Wrong door', body: 'Send them on. Say which door.' },
    briefing: 'Opens at 6. It is 5:50.',
  },
  groups: {
    name: 'Groups and families',
    needs: 'Needs Groups in this session',
    guide: { title: 'Group on one pass', body: 'Count heads. Separate passes: scan each.' },
    briefing: 'A family of five, a pass for four.',
  },
  photo_name: {
    name: 'Photo and name',
    needs: 'Needs Show photo in this session',
    guide: { title: "Someone else's pass", body: 'Read the name. Undo, then Look up.' },
    briefing: 'Green, but the photo is not them.',
  },
  screenshots: {
    name: 'Screenshots and copies',
    needs: 'Needs a door with entry limits',
    guide: { title: 'Screenshot', body: 'Scan it. Already in means a second person.' },
    briefing: 'They show a screenshot.',
  },
  offline: {
    name: 'Offline',
    needs: 'Needs an offline mode in this session',
    guide: {
      title: 'Offline',
      body: 'Follow this door. Back online: check Recent. Do not rescan.',
    },
    briefing: 'Wi-Fi drops with a queue.',
  },
  printed: {
    name: 'PassPrint',
    needs: 'Needs a template with a print design',
    guide: { title: 'PassPrint', body: 'Scan the code. Reprinted: check ID.' },
    briefing: 'A ticket reads Reprinted.',
  },
  capacity: {
    name: 'Capacity',
    needs: 'Needs a counted place or a hard limit',
    guide: { title: 'Room full', body: 'Hold the queue. Full means nobody.' },
    briefing: 'Full, and a member has a class.',
  },
  approval: {
    name: 'Greenlight',
    consoleName: 'Manager approval',
    consoleNeeds: 'Needs manager approval in this session',
    needs: 'Needs a Greenlight in this session',
    guide: {
      title: 'Needs a Greenlight',
      body: 'Ask. Keep scanning. Far away: reach them. Never a PIN by phone.',
    },
    briefing: 'Needs a Greenlight, and the manager is on break.',
  },
  visitors: {
    name: 'Visitors and guests',
    needs: 'Needs a guest or visitor template',
    guide: { title: 'Guest pass', body: 'Check the day. Ended: send to the desk.' },
    briefing: 'A guest pass from yesterday.',
  },
  tags: {
    name: 'Tags and NFC',
    needs: 'Needs tags or NFC in this session',
    guide: { title: "Tag won't read", body: 'Hold it flat. Lost tag: keep it, call security.' },
    briefing: "The tag won't read.",
  },
  badges: {
    name: 'Staff badges',
    needs: 'Needs BadgeIn or a staff badge template',
    guide: { title: 'Staff badge', body: "Follow the badge's line." },
    briefing: "A badge with someone else's photo.",
  },
  counter: {
    name: 'Counter and balance',
    needs: 'Needs a stamp, store or coupon template',
    guide: { title: 'Not enough balance', body: 'Read the line.' },
    briefing: 'Not enough balance, and they insist.',
  },
  pickup: {
    name: 'Pickup',
    needs: 'Needs a pickup template',
    guide: { title: 'Someone else collecting', body: 'Check ID.' },
    briefing: 'Already collected, they say no.',
  },
  house_rules: {
    name: 'House rules',
    needs: 'Added by hand',
    guide: null,
    briefing: 'What is the first house rule?',
  },
  livecode: {
    name: LIVE_CODE_COPY.name,
    needs: `Needs ${LIVE_CODE_COPY.name} accepted at this door`,
    guide: {
      title: SCAN_REASON_COPY.rolling_static.headline,
      body: SCAN_REASON_COPY.rolling_static.sub,
    },
    briefing: 'A screenshot of a pass from last week.',
  },
  marquee: {
    name: DEVICE_TYPE_COPY.names.customer,
    needs: `Needs a paired ${DEVICE_TYPE_COPY.names.customer}`,
    guide: { title: DEVICE_TYPE_COPY.names.customer, body: 'They see a softer word. Read yours.' },
    briefing: 'The screen says Please see the desk.',
  },
};

/** Console reason per signal: the marker's words. `{n}` is the count where the signal has one. */
export const MODULE_REASON_COPY: Record<SetupSignal, string> = {
  checkin_limited: 'Entry limits on',
  tracks_in_out: 'Tracks in and out',
  event_pinned: 'Event set',
  hours_set: 'Hours set',
  several_doors: '{n} doors',
  bundle_template: 'Pass bundles in use',
  show_photo: 'Show photo on',
  offline_decide_or_list: 'Works offline',
  print_design_template: '{n} templates print',
  counted_place: 'Counted place',
  hard_limit: 'Hard limit set',
  produces_needs_approval: 'Let in again needs approval',
  guest_template: 'Guest template',
  tags_on: 'Tags on',
  badge_signin: 'BadgeIn on',
  badge_template: 'Staff badge template',
  stamp_store_coupon_template: 'Stamp, store or coupon template',
  pickup_template: 'Pickup template',
  livecode_in_use: `${LIVE_CODE_COPY.name} on {n} templates`,
  marquee_paired: `{n} ${DEVICE_TYPE_COPY.names.customer} screens paired`,
  lobby_paired: '{n} Lobby screens paired',
  operator_paired: `{n} ${DEVICE_TYPE_COPY.names.operator}s paired`,
  managers_set: '{n} managers',
  tags_linked: '{n} tags linked',
  guest_codes: 'Guest codes in use',
  prints_issued: '{n} printed passes',
};

/** Gate and preset words of a module row. `{plan}` is the plan's name, `{preset}` the preset's. */
export const MODULE_GATE_COPY = {
  plan: 'Included from {plan}',
  setup: 'Not in this setup',
  preset: '{preset} setup',
} as const;

/** Group headings of the module picker. */
export const MODULE_GROUP_COPY: Record<ModuleGroupId, string> = {
  door: 'Door',
  codes: 'Codes',
  staff: 'Staff',
  guests: 'Guests',
  screens: 'Screens',
  other: 'Other',
};
