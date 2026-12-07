import type { Check } from '../../lesson-types.ts';
import { defineLesson } from '../../lesson-types.ts';

/** The Lobby's own device, by the id the page launched the lesson with. */
const screenIs = (...screens: string[]): Check => ({
  any: screens.map((screen) => ({
    entity: 'lobby-device',
    where: { id: { context: 'deviceId' }, screen },
  })),
});

/** What the Lobby screen shows once a guest is being served. */
const SERVING = ['welcome', 'choose', 'partial', 'goodbye'];

/** Every screen but paused: the Lobby is back, even if a guest arrived first. */
const AWAKE = ['home', ...SERVING];

/**
 * Opening the Lobby: the Lobby's device page. There is no staff-practice state, so the checks read the
 * screen the device reports (`kiosk-status`): paused, then back to home. The guest-view chapter waits
 * for "Accepted here / How to scan" (#1327).
 */
export const lesson = defineLesson({
  id: 'open-the-lobby',
  version: 1,
  title: 'Opening the Lobby',
  area: 'Scanning',
  minutes: 6,
  scope: 'org',
  paths: ['set-up-a-lobby'],
  routes: ['/admin/o/$orgId/scanning/sessions/$sessionId_/devices/$deviceId'],
  requiresContext: ['deviceId'],
  needs: { caps: ['scanning:manage'], features: ['scanning.selfCheckIn'] },
  chapters: [
    {
      title: 'Read the page',
      result: 'You have seen what the Lobby screen shows and where its settings are.',
      minutes: 2,
      steps: [
        {
          kind: 'point',
          title: 'Now',
          body: 'Now shows the Lobby screen as a guest sees it, without names.',
          target: 'lobby-now',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: 'Settings',
          body: 'Press Edit on Settings and read Staffed hours.',
          target: 'lobby-settings-edit',
          in: 'page',
          check: { clicked: 'lobby-settings-edit' },
          hint: 'Staffed hours decide when the front-desk text shows.',
        },
      ],
    },
    {
      title: 'Pause and resume',
      result: 'You paused the Lobby screen and brought it back.',
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: 'Pause',
          body: 'Press Pause and confirm. Pause at close; revoke only a lost tablet.',
          target: 'lobby-pause',
          in: 'page',
          check: { all: [{ clicked: 'lobby-pause' }, screenIs('paused')] },
          hint: 'The screen changes at its next check-in, a few seconds on.',
        },
        {
          kind: 'do',
          title: 'Resume',
          body: 'Press Resume.',
          target: 'lobby-resume',
          in: 'page',
          check: { all: [{ clicked: 'lobby-resume' }, screenIs(...AWAKE)] },
          hint: 'The screen changes at its next check-in, a few seconds on.',
        },
      ],
    },
    {
      title: 'What guests see',
      result: 'You have seen the Lobby serve a guest.',
      minutes: 1,
      blockedUntil: 'marker:lobby-accepted-1327',
      needs: ['template', 'pass:alex'],
      steps: [
        {
          kind: 'point',
          title: 'Accepted here',
          body: 'Accepted here lists the pass types this Lobby takes: Phone wallet, Card or tag, Printed pass.',
          target: 'lobby-now',
          in: 'outside',
          check: { next: true },
        },
        {
          kind: 'do',
          title: 'How to scan',
          body: 'On the Lobby screen, open How to scan, then show Alex Morgan’s practice pass.',
          target: 'lobby-now',
          in: 'outside',
          check: screenIs(...SERVING),
        },
      ],
    },
  ],
});
