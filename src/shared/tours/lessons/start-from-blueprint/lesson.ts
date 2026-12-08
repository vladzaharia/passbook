import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { pick, make, template } = COPY;
const USE = '/admin/o/$orgId/blueprints/$blueprintId_/use';

export const lesson = defineLesson({
  id: 'start-from-blueprint',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 5,
  scope: 'org',
  paths: ['launch-a-pass', 'design-a-pass', 'print-cards-and-paper'],
  routes: ['/admin/o/$orgId/blueprints/', '/admin/o/$orgId/templates/$templateId'],
  needs: { caps: ['templates:author'] },
  chapters: [
    {
      title: pick.chapter,
      result: pick.result,
      minutes: 2,
      steps: [
        {
          kind: 'point',
          title: pick.groupTitle,
          body: pick.groupBody,
          target: 'bp-group',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: pick.findTitle,
          body: pick.findBody,
          target: 'bp-search',
          in: 'page',
          check: { field: 'bp-search', matches: '[sS]tamp' },
        },
        {
          kind: 'do',
          title: pick.useTitle,
          body: pick.useBody,
          target: 'bp-use-stamp',
          in: 'page',
          check: { route: USE },
        },
      ],
    },
    {
      title: make.chapter,
      result: make.result,
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: make.nameTitle,
          body: make.nameBody,
          target: 'bp-name',
          in: 'wizard',
          check: { field: 'bp-name', matches: `^${template}` },
        },
        {
          kind: 'do',
          title: make.nextTitle,
          body: make.nextBody,
          target: 'bp-name',
          in: 'wizard',
          check: { field: 'bp-colour', filled: true },
        },
        {
          kind: 'do',
          title: make.logoTitle,
          body: make.logoBody,
          hint: make.logoHint,
          target: 'bp-logo',
          in: 'wizard',
          check: { field: 'bp-logo', filled: true },
        },
        {
          kind: 'do',
          title: make.colourTitle,
          body: make.colourBody,
          target: 'bp-colour',
          in: 'wizard',
          check: { field: 'bp-colour', matches: '^(?!Blueprint)' },
        },
        {
          kind: 'do',
          title: make.goalTitle,
          body: make.goalBody,
          target: 'bp-details',
          in: 'wizard',
          check: { field: 'bp-details', equals: '8' },
        },
        {
          kind: 'do',
          title: make.createTitle,
          body: make.createBody,
          target: 'bp-details',
          in: 'wizard',
          hint: make.createHint,
          check: {
            all: [
              { route: '/admin/o/$orgId/templates/$templateId' },
              {
                entity: 'template',
                where: { id: { param: 'templateId' } },
                since: 'createdAt',
                mark: 'made',
              },
            ],
          },
        },
      ],
    },
  ],
});
