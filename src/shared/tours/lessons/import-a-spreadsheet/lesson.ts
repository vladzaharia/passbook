import type { Check } from '../../lesson-types.ts';
import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { start, check, issue, undo } = COPY;

const IMPORT_ROUTES = [
  '/admin/o/$orgId/passes/import/',
  '/admin/passes/import/',
  '/admin/passes/import',
];
const IMPORT_PAGE = [
  '/admin/o/$orgId/passes/import/$importId',
  '/admin/passes/import/$importId',
] as const;

const onRoute = (ids: readonly string[]): Check => ({ any: ids.map((route) => ({ route })) });

/** How many imported passes one run can mark: slot 1 up to this many. */
const SLOTS = COPY.rowLimit;

/** Every imported pass the list holds, marked as practice, so Discard removes them all. */
const importedPasses = (): Check => {
  const branch = (n: number): Check => ({
    all: Array.from({ length: n }, (_, i) => ({
      entity: 'import-pass',
      where: { slot: i + 1 },
      mark: `p${i + 1}`,
    })),
  });
  return { any: Array.from({ length: SLOTS }, (_, i) => branch(SLOTS - i)) };
};

export const lesson = defineLesson({
  id: 'import-a-spreadsheet',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 7,
  scope: 'org',
  paths: ['connect-your-data'],
  routes: ['/admin/o/$orgId/passes/import/'],
  needs: { caps: ['passes:operate'] },
  chapters: [
    {
      title: start.chapter,
      result: start.result,
      minutes: 2,
      needs: ['template'],
      steps: [
        {
          kind: 'do',
          title: start.openTitle,
          body: start.openBody,
          target: 'im-open',
          in: 'page',
          check: onRoute(IMPORT_ROUTES),
        },
        {
          kind: 'point',
          title: start.templateTitle,
          body: start.templateBody,
          target: 'im-template',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'point',
          title: start.sampleTitle,
          body: start.sampleBody,
          target: 'im-sample',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: start.sourceTitle,
          body: start.sourceBody,
          target: 'im-source',
          in: 'page',
          hint: start.sourceHint,
          check: {
            all: [
              { any: IMPORT_PAGE.map((route) => ({ route })) },
              { entity: 'pass-import', where: {}, min: 1 },
            ],
          },
        },
      ],
    },
    {
      title: check.chapter,
      result: check.result,
      minutes: 2,
      steps: [
        {
          kind: 'point',
          title: check.matchTitle,
          body: check.matchBody,
          target: 'im-wizard',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: check.rowsTitle,
          body: check.rowsBody,
          target: 'im-wizard',
          in: 'page',
          check: {
            any: [
              { entity: 'pass-import', where: { state: 'ready' } },
              { entity: 'pass-import', where: { state: 'done' } },
            ],
          },
        },
        {
          kind: 'point',
          title: check.tilesTitle,
          body: check.tilesBody,
          target: 'im-wizard',
          in: 'page',
          check: { next: true },
        },
      ],
    },
    {
      title: issue.chapter,
      result: issue.result,
      minutes: 2,
      steps: [
        {
          kind: 'do',
          title: issue.issueTitle,
          body: issue.issueBody,
          target: 'im-wizard',
          in: 'page',
          check: { all: [{ entity: 'pass-import', where: { state: 'done' } }, importedPasses()] },
        },
      ],
    },
    {
      title: undo.chapter,
      result: undo.result,
      minutes: 1,
      steps: [
        {
          kind: 'point',
          title: undo.seeTitle,
          body: undo.seeBody,
          target: 'im-wizard',
          in: 'page',
          check: { next: true },
        },
        {
          kind: 'do',
          title: undo.undoTitle,
          body: undo.undoBody,
          target: 'im-undo',
          in: 'page',
          hint: undo.undoHint,
          check: { entity: 'pass-import', where: { undone: true } },
        },
      ],
    },
  ],
});
