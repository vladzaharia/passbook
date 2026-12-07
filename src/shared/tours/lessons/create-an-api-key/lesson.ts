import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { make, revoke } = COPY;

export const lesson = defineLesson({
  id: 'create-an-api-key',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 4,
  scope: 'org',
  paths: ['build-on-the-api'],
  routes: ['/admin/o/$orgId/api-keys/'],
  needs: { caps: ['integrations:manage'] },
  chapters: [
    {
      title: make.chapter,
      result: make.result,
      minutes: 3,
      steps: [
        {
          kind: 'do',
          title: make.newTitle,
          body: make.newBody,
          target: 'ak-create',
          in: 'page',
          check: { open: 'dialog', target: 'ak-name' },
        },
        {
          kind: 'do',
          title: make.nameTitle,
          body: make.nameBody,
          target: 'ak-name',
          in: 'wizard',
          check: { field: 'ak-name', equals: COPY.key },
        },
        {
          kind: 'do',
          title: make.toAccessTitle,
          body: make.toAccessBody,
          target: 'ak-name',
          in: 'wizard',
          check: { open: 'dialog', target: 'ak-access' },
        },
        {
          kind: 'do',
          title: make.accessTitle,
          body: make.accessBody,
          target: 'ak-access',
          in: 'wizard',
          check: { field: 'ak-access', matches: '^Read only' },
        },
        {
          kind: 'do',
          title: make.toLimitsTitle,
          body: make.toLimitsBody,
          target: 'ak-access',
          in: 'wizard',
          check: { open: 'dialog', target: 'ak-ips' },
        },
        {
          kind: 'point',
          title: make.limitsTitle,
          body: make.limitsBody,
          target: 'ak-ips',
          in: 'wizard',
          check: { next: true },
        },
        {
          kind: 'do',
          title: make.createTitle,
          body: make.createBody,
          target: 'ak-ips',
          in: 'wizard',
          hint: make.createHint,
          // The secret panel shows only after this wizard made a key; the adapter lists the person's own keys, newest first.
          check: {
            all: [
              { open: 'dialog', target: 'ak-secret' },
              { entity: 'api-key', where: { name: COPY.key, mode: 'test' }, mark: 'key' },
            ],
          },
        },
        {
          kind: 'do',
          title: make.copyTitle,
          body: make.copyBody,
          target: 'ak-secret',
          in: 'wizard',
          check: { clicked: 'ak-secret' },
        },
      ],
    },
    {
      title: revoke.chapter,
      result: revoke.result,
      minutes: 1,
      steps: [
        {
          kind: 'do',
          title: revoke.menuTitle,
          body: revoke.menuBody,
          target: 'ak-list',
          in: 'page',
          check: { open: 'menu' },
        },
        {
          kind: 'do',
          title: revoke.revokeTitle,
          body: revoke.revokeBody,
          target: 'ak-list',
          in: 'menu',
          check: { entity: 'api-key-revoked', where: { id: { made: 'key' } } },
        },
      ],
    },
  ],
});
