import { OPEN_A_DOOR_COPY as c } from '../../../copy/rehearsal-open-a-door.ts';
import { defineLesson, type LessonStep } from '../../lesson-types.ts';

const alex = { kit: 'pass:door-alex' };
/** A live check-in since the lesson began: an undo row is not one, and an undone check-in no longer counts. */
const checkedIn = (pass: { kit: string }) => ({
  entity: 'scan-result',
  where: { passId: pass, kind: 'check_in', outcome: 'ok', undoneAt: null },
  since: 'at',
});

/** A scan step: the scanner is another page, so the step is outside the Console and ticks from the server. */
const outside = (s: Omit<LessonStep, 'in'>): LessonStep => ({ ...s, in: 'outside' });

export const lesson = defineLesson({
  id: 'open-a-door',
  version: 1,
  title: c.title,
  area: c.area,
  minutes: 13,
  scope: 'org',
  paths: ['design-the-scan-screen', 'run-a-door', 'set-up-a-lobby'],
  routes: ['/admin/scanning'],
  needs: {
    caps: [
      'templates:author',
      'templates:publish',
      'passes:operate',
      'scanning:manage',
      'scanning:read',
    ],
  },
  chapters: [
    {
      title: c.open.chapter,
      result: c.open.result,
      minutes: 3,
      needs: ['template:door', 'session:door', 'staff:sam', 'device', 'pass:door-alex'],
      steps: [
        outside({
          kind: 'do',
          title: c.open.openTitle,
          body: c.open.openBody,
          hint: c.open.openHint,
          target: 'stage-inputs',
          check: {
            entity: 'scanning-session',
            where: { id: { kit: 'session:door' } },
          },
        }),
        outside({
          kind: 'do',
          title: c.open.alexTitle,
          body: c.open.alexBody,
          hint: c.open.alexHint,
          target: 'stage-inputs',
          check: checkedIn(alex),
        }),
      ],
    },
    {
      title: c.result.chapter,
      result: c.result.result,
      minutes: 3,
      steps: [
        outside({
          kind: 'point',
          title: c.result.verdictTitle,
          body: c.result.verdictBody,
          target: 'scan-verdict',
          check: { next: true },
        }),
        outside({
          kind: 'do',
          title: c.result.undoTitle,
          body: c.result.undoBody,
          hint: c.result.undoHint,
          target: 'scan-strip-undo',
          // An undo marks the check-in it reverses: undone after the lesson began.
          check: {
            entity: 'scan-result',
            where: { kind: 'check_in', passId: alex },
            since: 'undoneAt',
          },
        }),
        outside({
          kind: 'do',
          title: c.result.againTitle,
          body: c.result.againBody,
          target: 'stage-inputs',
          check: checkedIn(alex),
        }),
      ],
    },
    {
      title: c.more.chapter,
      result: c.more.result,
      minutes: 3,
      needs: ['pass:door-maya', 'pass:door-leo'],
      steps: [
        outside({
          kind: 'point',
          title: c.result.recentTitle,
          body: c.result.recentBody,
          target: 'stage-recent',
          check: { next: true },
        }),
        outside({
          kind: 'do',
          title: c.more.mayaTitle,
          body: c.more.mayaBody,
          target: 'stage-inputs',
          check: checkedIn({ kit: 'pass:door-maya' }),
        }),
        outside({
          kind: 'do',
          title: c.more.leoTitle,
          body: c.more.leoBody,
          target: 'scan-count',
          check: checkedIn({ kit: 'pass:door-leo' }),
        }),
      ],
    },
    {
      title: c.help.chapter,
      result: c.help.result,
      minutes: 2,
      blockedUntil: 'marker:call-manager-1349',
      steps: [
        outside({
          kind: 'do',
          title: c.help.callTitle,
          body: c.help.callBody,
          target: 'scan-call-manager',
          check: { entity: 'scan-result', where: { reason: 'needs_approval' } },
        }),
      ],
    },
    {
      title: c.pill.chapter,
      result: c.pill.result,
      minutes: 2,
      blockedUntil: 'marker:livecode-pill-cf6',
      steps: [
        outside({
          kind: 'do',
          title: c.pill.pillTitle,
          body: c.pill.pillBody,
          target: 'live-code-pill',
          check: { entity: 'scan-result', where: { passId: alex, method: 'livecode' } },
        }),
      ],
    },
  ],
});
