import { defineLesson, type LessonStep } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { read, hold, scan } = COPY;
const session = { kit: 'session:front-desk' } as const;
const alex = { kit: 'pass:alex' } as const;

/** The scanner is its own page: its steps sit outside the Console and never count as a wrong turn. */
const outside = (step: LessonStep): LessonStep => ({ ...step, in: 'outside' });

export const lesson = defineLesson({
  id: 'run-the-session',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 9,
  scope: 'org',
  paths: ['design-the-scan-screen', 'run-a-door'],
  routes: ['/admin/o/$orgId/scanning'],
  needs: { caps: ['scanning:manage'] },
  chapters: [
    {
      title: read.chapter,
      result: read.result,
      minutes: 3,
      needs: ['template', 'session:front-desk'],
      steps: [
        {
          kind: 'do',
          title: read.openTitle,
          body: read.openBody,
          target: 'ss-list',
          in: 'page',
          check: {
            route: '/admin/o/$orgId/scanning/sessions/$sessionId',
            params: { sessionId: session },
          },
        },
        {
          kind: 'point',
          title: read.setupTitle,
          body: read.setupBody,
          target: 'ss-setup',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: read.devicesTitle,
          body: read.devicesBody,
          target: 'ss-devices',
          in: 'page',
          check: { clicked: 'ss-devices' },
        },
        {
          kind: 'do',
          title: read.activityTitle,
          body: read.activityBody,
          target: 'ss-activity',
          in: 'page',
          check: { clicked: 'ss-activity' },
        },
        {
          kind: 'do',
          title: read.tonightTitle,
          body: read.tonightBody,
          target: 'ss-tonight',
          in: 'page',
          check: { clicked: 'ss-tonight' },
        },
      ],
    },
    {
      title: hold.chapter,
      result: hold.result,
      minutes: 2,
      needs: ['template', 'session:front-desk'],
      steps: [
        {
          kind: 'do',
          title: hold.menuTitle,
          body: hold.menuBody,
          target: 'ss-more',
          in: 'page',
          check: { open: 'menu' },
        },
        {
          kind: 'do',
          title: hold.pauseTitle,
          body: hold.pauseBody,
          target: 'ss-more',
          in: 'menu',
          check: {
            entity: 'session-status',
            where: { id: session, status: 'paused' },
            since: 'updatedAt',
          },
        },
        {
          kind: 'do',
          title: hold.resumeTitle,
          body: hold.resumeBody,
          target: 'ss-resume',
          in: 'page',
          check: {
            entity: 'session-status',
            where: { id: session, status: 'active' },
            since: 'updatedAt',
          },
        },
      ],
    },
    {
      title: scan.chapter,
      result: scan.result,
      minutes: 4,
      needs: ['template', 'session:front-desk', 'pass:alex', 'device'],
      steps: [
        {
          kind: 'do',
          title: scan.openTitle,
          body: scan.openBody,
          target: 'ss-scan-admin',
          in: 'page',
          check: { clicked: 'ss-scan-admin' },
        },
        outside({
          kind: 'point',
          title: scan.lookTitle,
          body: scan.lookBody,
          target: 'ss-scan-admin',
          check: { next: true },
        }),
        outside({
          kind: 'do',
          title: scan.checkTitle,
          body: scan.checkBody,
          hint: scan.checkHint,
          target: 'ss-scan-admin',
          // The learner's own Test check-in on the kit pass since the lesson began: not an undo, not an undone check-in.
          // Front desk takes the stamp card, whose action is Add stamp; a door pass checks in.
          check: {
            any: ['add', 'check_in'].map((kind) => ({
              entity: 'scan-result' as const,
              where: {
                passId: alex,
                kind,
                outcome: 'ok',
                undoneAt: null,
                actorUserId: { me: 'userId' },
              },
              since: 'at',
            })),
          },
        }),
      ],
    },
  ],
});
