import type { EntitlementKey } from '../contracts/entitlements/registry.ts';
import type { OrgCapability } from '../contracts/org-membership.ts';

/** One entry of a path: a lesson, or a page tour (`tour: true`). */
export interface PathEntry {
  id: string;
  minutes: number;
  tour?: true;
  /** Listed under "more" in the path, outside its total. */
  more?: true;
  /** Written but waiting on something outside Rehearsal; `LESSON_META.blockedUntil` names it. */
  blocked?: true;
}

/** Who sees a path tile. Capabilities and plan features, never role names. */
export interface PathAccess {
  scope: 'org' | 'platform';
  /** The person must hold every one of these. */
  caps: readonly OrgCapability[];
  /** Plan features the org must have: a flag is on, a limit is above zero. A lesson runs in Test, so a Live-only gate does not hide a tile. */
  features?: readonly EntitlementKey[];
  /** Shown to a sandbox (`membership.testOnly`). */
  sandbox?: true;
}

export interface LessonPath {
  id: string;
  title: string;
  /** What the person has at the end. */
  outcome: string;
  /** Key of the tile art (plan-icon style entity art). */
  art: string;
  access: PathAccess;
  entries: readonly PathEntry[];
}

const lesson = (id: string, minutes: number, extra?: Partial<PathEntry>): PathEntry => ({
  id,
  minutes,
  ...extra,
});
const tour = (id: string, minutes: number): PathEntry => ({ id, minutes, tour: true });

/** Curriculum §2: eleven paths. A lesson in more than one path is ticked in each once done. */
export const PATHS: readonly LessonPath[] = [
  {
    id: 'launch-a-pass',
    title: 'Launch a pass',
    outcome: 'Your own template, released, on your phone, and a pass issued from it.',
    art: 'passes',
    access: { scope: 'org', caps: ['templates:author', 'passes:operate'], sandbox: true },
    entries: [
      lesson('start-from-blueprint', 5),
      lesson('try-and-release', 6),
      lesson('issue-a-pass', 5),
      lesson('manage-a-pass', 8),
    ],
  },
  {
    id: 'design-a-pass',
    title: 'Design a pass',
    outcome: 'A template with your fields, inputs and stamps, saved as v2 and rolled out.',
    art: 'templates',
    access: { scope: 'org', caps: ['templates:author'], sandbox: true },
    entries: [
      lesson('start-from-blueprint', 5),
      lesson('design-a-pass', 20),
      lesson('roll-out-a-version', 6),
    ],
  },
  {
    id: 'print-cards-and-paper',
    title: 'Print cards and paper',
    outcome: 'A card design on your template and one printed practice pass.',
    art: 'print',
    access: { scope: 'org', caps: ['templates:author', 'passes:operate'] },
    entries: [lesson('start-from-blueprint', 5), lesson('design-a-card', 18)],
  },
  {
    id: 'design-the-scan-screen',
    title: 'Design the scan screen',
    outcome: 'Your own scan screen, seen on a real scan of a practice pass.',
    art: 'scan-screen',
    access: { scope: 'org', caps: ['templates:author', 'scanning:manage'] },
    entries: [
      lesson('design-the-scan-screen', 19),
      lesson('open-a-door', 12),
      lesson('run-the-session', 9),
    ],
  },
  {
    id: 'run-a-door',
    title: 'Run a door',
    outcome: 'A Test session with staff, a paired device, and scans you can read.',
    art: 'door',
    access: { scope: 'org', caps: ['scanning:manage'] },
    entries: [
      lesson('open-a-door', 12),
      lesson('staff-and-pins', 6),
      lesson('pair-a-device', 9),
      lesson('run-the-session', 9),
      lesson('read-the-scan-log', 4),
      lesson('create-an-event', 6, { more: true }),
      lesson('count-a-room', 7, { more: true }),
      lesson('tags-and-keys', 9, { more: true }),
      lesson('build-a-session', 7, { more: true }),
    ],
  },
  {
    id: 'set-up-a-lobby',
    title: 'Set up a Lobby',
    outcome: 'A paired Test Lobby with a host, paused and resumed once; a waiver on walk-in plans.',
    art: 'lobby',
    access: { scope: 'org', caps: ['scanning:manage'], features: ['scanning.selfCheckIn'] },
    entries: [
      lesson('open-a-door', 12),
      lesson('set-up-a-lobby', 13),
      lesson('open-the-lobby', 6),
      lesson('write-a-waiver', 5, { more: true }),
    ],
  },
  {
    id: 'message-holders',
    title: 'Message holders',
    outcome: 'A sent Test message, an automatic reminder, a bundle and a join link.',
    art: 'messages',
    access: {
      scope: 'org',
      caps: ['passes:operate', 'messages:manage'],
      features: ['messages.perDay'],
    },
    entries: [
      lesson('send-messages', 11),
      lesson('bundles-and-join-links', 5),
      lesson('change-many-passes', 6),
    ],
  },
  {
    id: 'connect-your-data',
    title: 'Connect your data',
    outcome: 'Passes from a spreadsheet and a Test webhook endpoint.',
    art: 'connections',
    access: { scope: 'org', caps: ['passes:operate', 'integrations:manage'] },
    entries: [
      lesson('import-a-spreadsheet', 7),
      lesson('send-webhooks', 7),
      lesson('connect-a-source', 14, { blocked: true }),
      lesson('other-sources', 14, { blocked: true }),
    ],
  },
  {
    id: 'set-up-your-organization',
    title: 'Set up your organization',
    outcome: 'Your logo and colours on passes, the time zone set, a colleague invited.',
    art: 'org',
    access: { scope: 'org', caps: ['org:manage', 'members:manage'] },
    entries: [
      tour('settings', 1),
      lesson('set-your-brand', 7),
      lesson('invite-a-member', 4),
      tour('plan', 1),
    ],
  },
  {
    id: 'build-on-the-api',
    title: 'Build on the API',
    outcome: 'A Test key, a first call, a captured webhook, a pass on your phone.',
    art: 'api',
    access: { scope: 'org', caps: ['integrations:manage'], sandbox: true },
    entries: [
      lesson('quickstart', 5, { blocked: true }),
      lesson('create-an-api-key', 4),
      lesson('use-the-workbench', 12),
      lesson('send-webhooks', 7),
    ],
  },
  {
    id: 'run-the-platform',
    title: 'Run the platform',
    outcome: 'A practice org with a plan override, a read of the catalog and wallet accounts.',
    art: 'platform',
    access: { scope: 'platform', caps: [] },
    entries: [
      tour('platform', 1),
      lesson('create-an-org', 9),
      lesson('invite-a-user', 5),
      lesson('edit-the-catalog', 11),
      lesson('wallet-accounts', 11),
      lesson('platform-api-keys', 4),
    ],
  },
];

/** The planned time of every lesson named in a path, for the ±20 % rule in check-tours. */
export const PLANNED_MINUTES: Readonly<Record<string, number>> = Object.fromEntries(
  PATHS.flatMap((p) => p.entries.filter((e) => !e.tour).map((e) => [e.id, e.minutes] as const)),
);

/** The paths a lesson id appears in. */
export function pathsOfLesson(id: string): string[] {
  return PATHS.filter((p) => p.entries.some((e) => e.id === id && !e.tour)).map((p) => p.id);
}
