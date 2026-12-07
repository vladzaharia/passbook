import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

/** The Workbench has no lesson host yet, so this stays blocked until RH5 mounts one there. */
export const lesson = defineLesson({
  id: 'quickstart',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 5,
  scope: 'org',
  paths: ['build-on-the-api'],
  routes: [],
  needs: { caps: ['integrations:manage'] },
  blockedUntil: 'marker:workbench-lesson-host',
  chapters: [
    {
      title: COPY.chapter,
      result: COPY.result,
      minutes: 5,
      steps: [
        {
          kind: 'point',
          title: COPY.progressTitle,
          body: COPY.progressBody,
          target: 'qs-progress',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: COPY.finishTitle,
          body: COPY.finishBody,
          target: 'qs-steps',
          in: 'page',
          hint: COPY.finishHint,
          check: { entity: 'quickstart', where: { done: true } },
        },
      ],
    },
  ],
});
