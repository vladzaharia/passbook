import { REHEARSAL_COPY } from '../../../copy/rehearsal.ts';
import { defineLesson } from '../../lesson-types.ts';

const { sample } = REHEARSAL_COPY;

/** A stub that exercises gen and check-tours. Blocked, so it never shows in paths or chips. */
export const lesson = defineLesson({
  id: 'rehearsal-sample',
  version: 1,
  title: sample.title,
  area: sample.area,
  minutes: 1,
  scope: 'org',
  paths: [],
  routes: [],
  needs: { caps: ['org:read'] },
  blockedUntil: 'marker:rehearsal-sample',
  chapters: [
    {
      title: sample.chapter,
      result: sample.result,
      minutes: 1,
      steps: [
        {
          kind: 'point',
          title: sample.point,
          body: sample.pointBody,
          target: 'scope-switcher',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: sample.open,
          body: sample.openBody,
          target: 'tours-button',
          in: 'page',
          check: { clicked: 'tours-button' },
        },
        {
          kind: 'do',
          title: sample.open,
          body: sample.openBody,
          target: 'tours-button',
          in: 'menu',
          check: { open: 'menu', target: 'tours-button' },
        },
      ],
    },
  ],
});
