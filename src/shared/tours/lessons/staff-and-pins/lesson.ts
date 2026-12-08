import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { add, reset, person } = COPY;

/**
 * Riley is a practice person: Test only, listed to the learner who made them, and never a seat or a
 * sign-in on Live. The Add staff dialog makes the row as a practice row while this lesson runs, and the
 * server refuses it outside Test, so the lesson only runs in Test.
 */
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
  testOnly: true,
  chapters: [
    {
      title: add.chapter,
      result: add.result,
      minutes: 3,
      // A replay starts clean: the learner's own earlier practice row is discarded first (Test only).
      needs: ['staff:fresh'],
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
          // The learner's own practice row, made since this run began; never matched by name, so a row kept from an earlier run neither ticks nor blocks.
          check: {
            all: [
              { open: 'dialog', target: 'st-pin' },
              {
                entity: 'scan-staff',
                where: { practice: true, createdBy: { me: 'userId' } },
                since: 'createdAt',
                mark: 'staff',
              },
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
