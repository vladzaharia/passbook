import { z } from 'zod';
import { SetupDirectionSchema } from './contracts/check-in.ts';
import { ScannerTagsSettingsSchema } from './contracts/nfc-tags.ts';
import { ScanCameraSettingSchema, ScanIdentifySettingSchema } from './contracts/scan-base.ts';
import { NOTE_SUGGESTION_CAP, NoteSchema } from './contracts/scan-history.ts';
import type { GroupSpec } from './contracts/scan-settings-view.ts';

/** Input, look up and identify groups of the Scanner and Operator screens; see `scan-settings-groups.ts`. */
const SESSION = ['session'] as const;
const SESSION_DEVICE = ['session', 'device'] as const;

const flow: GroupSpec = {
  key: 'flow',
  section: 'input',
  paths: ['flow'],
  levels: SESSION_DEVICE,
  presetable: true,
  schema: z.enum(['auto', 'choose']),
};
const defaultAction: GroupSpec = {
  key: 'defaultAction',
  section: 'input',
  paths: ['defaultActionId'],
  levels: SESSION,
  presetable: false,
  nullMeans: 'noDefaultAction',
  schema: z.string().min(1).max(32).nullable(),
};
const reader: GroupSpec = {
  key: 'reader',
  section: 'input',
  paths: ['reader'],
  levels: SESSION_DEVICE,
  presetable: true,
  schema: z.enum(['none', 'barcode', 'nfc']),
};
const direction: GroupSpec = {
  key: 'direction',
  section: 'input',
  paths: ['direction'],
  levels: SESSION_DEVICE,
  presetable: true,
  schema: SetupDirectionSchema,
};
const acceptAllTemplates: GroupSpec = {
  key: 'acceptAllTemplates',
  section: 'input',
  paths: ['acceptAllTemplates'],
  levels: SESSION,
  presetable: false,
  schema: z.boolean(),
};
const offline: GroupSpec = {
  key: 'offline',
  section: 'input',
  paths: ['offline'],
  levels: SESSION,
  presetable: false,
  schema: z.boolean(),
};
const whenOffline: GroupSpec = {
  key: 'whenOffline',
  section: 'input',
  paths: ['whenOffline'],
  levels: SESSION,
  presetable: false,
  schema: z.enum(['stop', 'decide', 'list']),
};
const noteSuggestions: GroupSpec = {
  key: 'noteSuggestions',
  section: 'input',
  paths: ['scan.noteSuggestions'],
  levels: ['org'],
  presetable: false,
  schema: z.array(NoteSchema).max(NOTE_SUGGESTION_CAP),
};

const lookup: GroupSpec = {
  key: 'lookup',
  section: 'lookup',
  paths: ['lookup'],
  levels: SESSION_DEVICE,
  presetable: true,
  schema: z.boolean(),
};
const lookupLimit: GroupSpec = {
  key: 'lookupLimit',
  section: 'lookup',
  paths: ['scan.lookupsPerHour'],
  levels: ['org'],
  presetable: false,
  schema: z.number().int().min(20).max(2000),
};

const identify: GroupSpec = {
  key: 'identify',
  section: 'identify',
  paths: ['identify'],
  levels: SESSION_DEVICE,
  presetable: false,
  schema: ScanIdentifySettingSchema,
};
const camera: GroupSpec = {
  key: 'camera',
  section: 'identify',
  paths: ['camera'],
  levels: SESSION_DEVICE,
  needs: 'camera',
  presetable: false,
  schema: ScanCameraSettingSchema,
};
const photo: GroupSpec = {
  key: 'photo',
  section: 'identify',
  paths: ['showPhoto'],
  levels: SESSION_DEVICE,
  presetable: true,
  schema: z.boolean(),
};
/** The role a device holds with nobody signed in: the lowest ceiling wins. */
const signInRole: GroupSpec = {
  key: 'signInRole',
  section: 'identify',
  paths: ['roleWithoutSignIn'],
  levels: SESSION,
  security: 'role_max',
  presetable: false,
  schema: z.enum(['door', 'desk']),
};
const staffSignIn: GroupSpec = {
  key: 'staffSignIn',
  section: 'identify',
  paths: ['staffSignIn'],
  levels: SESSION,
  presetable: false,
  schema: z.boolean(),
};
const approvals: GroupSpec = {
  key: 'approvals',
  section: 'identify',
  paths: ['approvals'],
  levels: SESSION,
  gate: 'scanning.approvals',
  presetable: false,
  schema: z.enum(['managers', 'desk']),
};
const letInAgain: GroupSpec = {
  key: 'letInAgain',
  section: 'identify',
  paths: ['letInAgain'],
  levels: SESSION,
  presetable: false,
  schema: z.enum(['anyone', 'manager', 'never']),
};
const tags: GroupSpec = {
  key: 'tags',
  section: 'identify',
  paths: ['tags'],
  levels: SESSION,
  gate: 'nfc.tags',
  needs: 'nfc',
  presetable: false,
  schema: ScannerTagsSettingsSchema,
};

export const INPUT_GROUPS: readonly GroupSpec[] = [
  flow,
  defaultAction,
  reader,
  direction,
  acceptAllTemplates,
  offline,
  whenOffline,
  noteSuggestions,
  lookup,
  lookupLimit,
  identify,
  camera,
  photo,
  signInRole,
  staffSignIn,
  approvals,
  letInAgain,
  tags,
];
