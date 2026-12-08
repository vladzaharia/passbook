import { type Check, defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { send, auto, later } = COPY;

const NEW = '/admin/o/$orgId/messages/new';
const templates: Check = { field: 'msg-templates', checked: true };
/** The learner's own kit template: the composer marks it, so a colleague's identical card cannot tick the step. */
const kitTemplate: Check = { field: 'msg-kit-template', checked: true };
const wizard = (target: string): Check => ({ open: 'dialog', target });
/** The learner's own Test message since the lesson started: the server filters by creator and start. */
const sent = (state: string): Check => ({
  entity: 'broadcast',
  where: { type: 'message', state },
  mark: 'message',
});

export const lesson = defineLesson({
  id: 'send-messages',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 11,
  scope: 'org',
  paths: ['message-holders'],
  routes: ['/admin/o/$orgId/messages/', NEW, '/admin/o/$orgId/messages/$broadcastId'],
  // Messages are plan-gated: per-day sends, scheduling and automatic messages.
  needs: {
    caps: ['passes:operate', 'messages:manage'],
    features: ['messages.perDay', 'messages.scheduled', 'messages.rules'],
  },
  chapters: [
    {
      title: send.chapter,
      result: send.result,
      minutes: 4,
      needs: ['template', 'pass:alex', 'pass:maya', 'pass:leo'],
      steps: [
        {
          kind: 'do',
          title: send.newTitle,
          body: send.newBody,
          target: 'msg-new',
          in: 'page',
          check: { route: NEW },
        },
        {
          kind: 'do',
          title: send.audienceTitle,
          body: send.audienceBody,
          target: 'msg-kit-template',
          in: 'page',
          check: kitTemplate,
        },
        {
          kind: 'do',
          title: send.quickTitle,
          body: send.quickBody,
          target: 'msg-quick',
          in: 'page',
          check: { field: 'msg-text', filled: true },
        },
        {
          kind: 'do',
          title: send.sendTitle,
          body: send.sendBody,
          target: 'msg-send',
          in: 'page',
          check: { open: 'dialog' },
        },
        {
          kind: 'do',
          title: send.confirmTitle,
          body: send.confirmBody,
          target: 'msg-send',
          in: 'dialog',
          check: { any: [sent('sent'), sent('partial')] },
        },
      ],
    },
    {
      title: auto.chapter,
      result: auto.result,
      minutes: 4,
      needs: ['template'],
      steps: [
        {
          kind: 'do',
          title: auto.newTitle,
          body: auto.newBody,
          target: 'rule-new',
          in: 'page',
          check: wizard('rule-passes'),
        },
        {
          kind: 'do',
          title: auto.passesTitle,
          body: auto.passesBody,
          target: 'rule-passes',
          in: 'wizard',
          check: wizard('rule-when'),
        },
        {
          kind: 'point',
          title: auto.whenTitle,
          body: auto.whenBody,
          target: 'rule-when',
          in: 'wizard',
          check: { next: true },
        },
        {
          kind: 'do',
          title: auto.messageTitle,
          body: auto.messageBody,
          target: 'rule-when',
          in: 'wizard',
          check: { field: 'rule-text', matches: `^${COPY.rule}$` },
        },
        {
          kind: 'do',
          title: auto.dueTitle,
          body: auto.dueBody,
          target: 'rule-message',
          in: 'wizard',
          check: wizard('rule-review'),
        },
        {
          kind: 'do',
          title: auto.saveTitle,
          body: auto.saveBody,
          target: 'rule-review',
          in: 'wizard',
          check: { entity: 'message-rule', where: { type: 'rule' }, mark: 'rule' },
        },
      ],
    },
    {
      title: later.chapter,
      result: later.result,
      minutes: 3,
      needs: ['template'],
      steps: [
        {
          kind: 'do',
          title: later.newTitle,
          body: later.newBody,
          target: 'msg-new',
          in: 'page',
          check: { route: NEW },
        },
        {
          kind: 'do',
          title: later.audienceTitle,
          body: later.audienceBody,
          target: 'msg-templates',
          in: 'page',
          check: templates,
        },
        {
          kind: 'do',
          title: later.kindTitle,
          body: later.kindBody,
          target: 'msg-kind',
          in: 'page',
          check: { field: 'msg-kind', matches: '^Field change$' },
        },
        {
          kind: 'do',
          title: later.whenTitle,
          body: later.whenBody,
          target: 'msg-when',
          in: 'page',
          check: { field: 'msg-when', matches: '^Schedule$' },
        },
        {
          kind: 'do',
          title: later.scheduleTitle,
          body: later.scheduleBody,
          target: 'msg-send',
          in: 'page',
          check: {
            entity: 'broadcast',
            where: { type: 'change', state: 'scheduled' },
            mark: 'change',
          },
        },
        {
          kind: 'do',
          title: later.cancelTitle,
          body: later.cancelBody,
          target: 'msg-cancel',
          in: 'page',
          check: {
            entity: 'broadcast',
            where: { id: { made: 'change' }, state: 'cancelled' },
          },
        },
      ],
    },
  ],
});
