import { type Check, defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { read, edit, lost } = COPY;

const tab = (id: string): Check => ({ field: `pass-tab-${id}`, checked: true });
const ROUTE = '/admin/o/$orgId/passes/$passId';
/** On the kit pass's own page. */
const onAlex: Check = { route: ROUTE, params: { passId: { kit: 'pass:alex' } } };
/** The learner's own action on a kit pass since the lesson started: the server filters by creator and start. */
const did = (type: string): Check => ({ entity: 'pass-action', where: { type } });

export const lesson = defineLesson({
  id: 'manage-a-pass',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 8,
  scope: 'org',
  paths: ['launch-a-pass'],
  routes: [ROUTE],
  needs: { caps: ['passes:operate'] },
  chapters: [
    {
      title: read.chapter,
      result: read.result,
      minutes: 2,
      needs: ['template', 'pass:alex'],
      steps: [
        {
          kind: 'do',
          title: read.devicesTitle,
          body: read.devicesBody,
          target: 'pass-tab-devices',
          in: 'page',
          check: { all: [onAlex, tab('devices')] },
        },
        {
          kind: 'do',
          title: read.syncTitle,
          body: read.syncBody,
          target: 'pass-tab-sync',
          in: 'page',
          check: tab('sync'),
        },
      ],
    },
    {
      title: edit.chapter,
      result: edit.result,
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: edit.fieldsTitle,
          body: edit.fieldsBody,
          target: 'pass-tab-fields',
          in: 'page',
          // The Save bar, with its Notify box, shows only while a field is changed.
          check: { field: 'pass-notify', checked: false },
        },
        {
          kind: 'point',
          title: edit.notifyTitle,
          body: edit.notifyBody,
          target: 'pass-notify',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: edit.saveTitle,
          body: edit.saveBody,
          target: 'pass-notify',
          in: 'page',
          check: did('edit'),
        },
        {
          kind: 'do',
          title: edit.logTitle,
          body: edit.logBody,
          target: 'pass-tab-sync',
          in: 'page',
          check: tab('sync'),
        },
        {
          kind: 'do',
          title: edit.updateTitle,
          body: edit.updateBody,
          target: 'pass-act-update',
          in: 'page',
          check: did('update'),
        },
      ],
    },
    {
      title: lost.chapter,
      result: lost.result,
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: lost.moreTitle,
          body: lost.moreBody,
          target: 'pass-more',
          in: 'menu',
          check: { open: 'menu' },
        },
        {
          kind: 'do',
          title: lost.rotateTitle,
          body: lost.rotateBody,
          target: 'pass-act-rotate',
          in: 'menu',
          check: did('rotate'),
        },
        {
          kind: 'do',
          title: lost.voidTitle,
          body: lost.voidBody,
          target: 'pass-act-void',
          in: 'page',
          check: did('void'),
        },
        {
          kind: 'do',
          title: lost.unvoidTitle,
          body: lost.unvoidBody,
          target: 'pass-act-unvoid',
          in: 'page',
          check: did('unvoid'),
        },
        {
          kind: 'point',
          title: lost.strongTitle,
          body: lost.strongBody,
          target: 'pass-more',
          in: 'page',
          check: { next: true },
        },
      ],
    },
  ],
});
