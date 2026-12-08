import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { add, reset, person } = COPY;

export const lesson = defineLesson({
  id: 'staff-and-pins',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 6,
  scope: 'org',
  paths: ['run-a-door'],
  routes: ['/admin/o/$orgId/scanning/'],
  needs: { caps: ['scanning:manage'] },
  chapters: [
    {
      title: add.chapter,
      result: add.result,
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: add.tabTitle,
          body: add.tabBody,
          target: 'st-tab',
          in: 'page',
          check: { clicked: 'st-tab' },
        },
        {
          kind: 'point',
          title: add.bannerTitle,
          body: add.bannerBody,
          target: 'st-banner',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: add.addTitle,
          body: add.addBody,
          target: 'st-add',
          in: 'page',
          check: { open: 'dialog', target: 'st-name' },
        },
        {
          kind: 'do',
          title: add.nameTitle,
          body: add.nameBody,
          target: 'st-name',
          in: 'dialog',
          check: { field: 'st-name', equals: person },
        },
        {
          kind: 'do',
          title: add.roleTitle,
          body: add.roleBody,
          target: 'st-role-desk',
          in: 'dialog',
          check: { field: 'st-role-desk', checked: true },
        },
        {
          kind: 'do',
          title: add.saveTitle,
          body: add.saveBody,
          target: 'st-name',
          in: 'dialog',
          // The PIN panel shows only after this dialog made the person; the adapter lists staff whose PIN was set since the lesson began.
          check: {
            all: [
              { open: 'dialog', target: 'st-pin' },
              { entity: 'scan-staff', where: { name: person }, mark: 'staff' },
            ],
          },
        },
        {
          kind: 'do',
          title: add.savedTitle,
          body: add.savedBody,
          target: 'st-pin',
          in: 'dialog',
          check: { field: 'st-pin', checked: true },
        },
      ],
    },
    {
      title: reset.chapter,
      result: reset.result,
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: reset.menuTitle,
          body: reset.menuBody,
          target: 'st-list',
          in: 'page',
          check: { open: 'menu' },
        },
        {
          kind: 'do',
          title: reset.editTitle,
          body: reset.editBody,
          target: 'st-list',
          in: 'menu',
          check: { open: 'dialog', target: 'st-name' },
        },
        {
          kind: 'do',
          title: reset.managerTitle,
          body: reset.managerBody,
          target: 'st-role-manager',
          in: 'dialog',
          check: { field: 'st-role-manager', checked: true },
        },
        {
          kind: 'do',
          title: reset.confirmTitle,
          body: reset.confirmBody,
          target: 'st-name',
          in: 'dialog',
          check: { entity: 'scan-staff', where: { id: { made: 'staff' }, role: 'manager' } },
        },
        {
          kind: 'do',
          title: reset.menuAgainTitle,
          body: reset.menuAgainBody,
          target: 'st-list',
          in: 'page',
          check: { open: 'menu' },
        },
        {
          kind: 'do',
          title: reset.resetTitle,
          body: reset.resetBody,
          target: 'st-list',
          in: 'menu',
          check: {
            all: [
              { open: 'dialog', target: 'st-pin' },
              { entity: 'scan-staff', where: { id: { made: 'staff' }, pinRenewed: true } },
            ],
          },
        },
        {
          kind: 'do',
          title: reset.newPinTitle,
          body: reset.newPinBody,
          target: 'st-pin',
          in: 'dialog',
          check: { field: 'st-pin', checked: true },
        },
      ],
    },
  ],
});
