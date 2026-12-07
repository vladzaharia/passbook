import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { fill, send, email } = COPY;

export const lesson = defineLesson({
  id: 'issue-a-pass',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 5,
  scope: 'org',
  paths: ['launch-a-pass'],
  routes: [
    '/admin/o/$orgId/passes/',
    '/admin/o/$orgId/passes/$passId',
    '/admin/o/$orgId/test-inbox/',
  ],
  needs: { caps: ['passes:operate'] },
  chapters: [
    {
      title: fill.chapter,
      result: fill.result,
      minutes: 3,
      needs: ['template'],
      steps: [
        {
          kind: 'do',
          title: fill.newTitle,
          body: fill.newBody,
          target: 'passes-new',
          in: 'page',
          check: { route: '/admin/o/$orgId/passes/new' },
        },
        {
          kind: 'do',
          title: fill.templateTitle,
          body: fill.templateBody,
          target: 'np-template',
          in: 'wizard',
          check: { field: 'np-template', matches: 'Corner Coffee kit' },
        },
        {
          kind: 'do',
          title: fill.nameTitle,
          body: fill.nameBody,
          target: 'np-holder',
          in: 'wizard',
          check: { field: 'np-holder', equals: 'Alex Morgan' },
        },
        {
          kind: 'do',
          title: fill.cardTitle,
          body: fill.cardBody,
          target: 'np-card',
          in: 'wizard',
          check: { field: 'np-card', equals: 'CARD-0001' },
        },
        {
          kind: 'do',
          title: fill.stampsTitle,
          body: fill.stampsBody,
          target: 'np-stamps',
          in: 'wizard',
          check: { field: 'np-stamps', equals: '3' },
        },
        {
          kind: 'do',
          title: fill.emailTitle,
          body: fill.emailBody,
          target: 'np-email',
          in: 'wizard',
          check: { field: 'np-email', equals: email },
        },
      ],
    },
    {
      title: send.chapter,
      result: send.result,
      minutes: 2,
      steps: [
        {
          kind: 'point',
          title: send.modeTitle,
          body: send.modeBody,
          target: 'np-review',
          in: 'wizard',
          check: { next: true },
        },
        {
          kind: 'do',
          title: send.createTitle,
          body: send.createBody,
          target: 'np-review',
          in: 'wizard',
          // The page it opens is the pass this wizard made: its id, made since the lesson began.
          check: {
            all: [
              { route: '/admin/o/$orgId/passes/$passId' },
              {
                entity: 'pass',
                where: {
                  id: { param: 'passId' },
                  holderEmail: email,
                  templateId: { kit: 'template' },
                },
                since: 'createdAt',
                mark: 'issued',
              },
            ],
          },
        },
        {
          kind: 'do',
          title: send.inboxTitle,
          body: send.inboxBody,
          target: 'nav-reach',
          in: 'page',
          check: { route: '/admin/o/$orgId/test-inbox/' },
        },
        {
          kind: 'do',
          title: send.readTitle,
          body: send.readBody,
          target: 'ti-row',
          in: 'page',
          check: { any: [{ open: 'sheet' }, { open: 'dialog' }] },
        },
      ],
    },
  ],
});
