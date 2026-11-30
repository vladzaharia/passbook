/** The content roles a design binds (01 2.6), by what a slot may do with each. */
import type { InfoKey } from '../template/paper-kinds-base.ts';

export type RoleKind = 'text' | 'time' | 'list' | 'days' | 'schedule' | 'count' | 'snapshot';

const INFO_KEYS = [
  'from',
  'fromCity',
  'fromFull',
  'toFull',
  'to',
  'toCity',
  'vehicle',
  'vehicleLabel',
  'pack',
  'gate',
  'gateLabel',
  'boards',
  'group',
  'party',
  'boardsLabel',
  'arrives',
  'arrivesZone',
  'with',
  'nights',
  'included',
  'team',
  'host',
  'company',
  'goTo',
  'zone',
  'credential',
  'number',
  'issued',
  'reward',
  'goal',
  'typeLabel',
  'venueLabel',
] as const satisfies readonly InfoKey[];

const BASE: Record<string, RoleKind> = {
  brand: 'text',
  title: 'text',
  kicker: 'text',
  noun: 'text',
  venue: 'text',
  address: 'text',
  room: 'text',
  directions: 'text',
  holder: 'text',
  type: 'text',
  section: 'text',
  row: 'text',
  seat: 'text',
  terms: 'text',
  plate: 'text',
  offer: 'text',
  offerNote: 'text',
  heroName: 'text',
  permitZone: 'text',
  mrz: 'text',
  orgSite: 'text',
  zone: 'text',
  start: 'time',
  end: 'time',
  doors: 'time',
  validFrom: 'time',
  validUntil: 'time',
  issued: 'time',
  facts: 'list',
  items: 'list',
  bring: 'list',
  help: 'list',
  extras: 'list',
  sessions: 'list',
  stops: 'list',
  sponsors: 'list',
  days: 'days',
  schedule: 'schedule',
  goal: 'count',
  uses: 'snapshot',
  stamps: 'snapshot',
  balance: 'snapshot',
};

/** Every role, `info.<key>` for the class facts. A null prototype: `constructor` is not a role. */
export const ROLES: Readonly<Record<string, RoleKind>> = Object.assign(
  Object.create(null) as Record<string, RoleKind>,
  BASE,
  Object.fromEntries(INFO_KEYS.map((k) => [`info.${k}`, 'text' as const])),
);

export const roleKind = (role: string): RoleKind | undefined => ROLES[role];

/** What a binding may name, per use. */
export const ROLE_USES = {
  text: ['text', 'time', 'count', 'snapshot'],
  list: ['list', 'days'],
  state: ['days', 'schedule', 'count', 'snapshot'],
  time: ['time'],
  highlight: ['text'],
  code: ['text'],
} as const satisfies Record<string, readonly RoleKind[]>;
export type RoleUse = keyof typeof ROLE_USES;

/** Snapshot roles: a count taken at print time. A filled or slashed state from one needs "at print". */
export const isSnapshot = (role: string): boolean => ROLES[role] === 'snapshot';

/** Things a design can need (`fits.needs`); the picker's `has` names those the template provides. */
export const PRINT_NEEDS = [
  'photo',
  'art',
  'logo',
  'seat',
  'schedule',
  'sessions',
  'days',
  'stops',
  'mrz',
  'stamps',
  'balance',
  'add',
] as const;
export type PrintNeed = (typeof PRINT_NEEDS)[number];
