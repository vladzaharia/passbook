import type { QueryClient } from '@tanstack/react-query';
import { PassListSchema } from '../../../../shared/contracts/passes.ts';
import { importKeys } from '../../../admin/passes/import/api.ts';
import { api } from '../../../lib/api.ts';
import type { EntityAdapter, EntityScope } from '../adapter.ts';
import { rowsOf } from '../adapter.ts';
import type { Row } from '../evaluate.ts';
import { importsSince, ownImports } from './pass-import.ts';

const key = (scope: EntityScope) => ['lesson', 'entity', 'import-pass', scope.orgId];
const asked = new Set<string>();
let askedFor = -1;

const mineIn = (qc: QueryClient, scope: EntityScope) =>
  ownImports(qc, scope).filter((imp) => imp.state === 'done' && imp.undo?.state !== 'done');

/** Fetch the passes of one import into the lesson key; a failure is retried on the next read. */
async function load(qc: QueryClient, scope: EntityScope, importId: string) {
  asked.add(importId);
  try {
    const data = await api.get('/api/v1/passes', PassListSchema, {
      query: { orgId: scope.orgId, importId, limit: 50 },
    });
    const rows = rowsOf(data).map((r) => ({ ...r, importId }));
    const rest = rowsOf(qc.getQueryData(key(scope))).filter((r) => r.importId !== importId);
    qc.setQueryData(key(scope), [...rest, ...rows]);
  } catch (e) {
    asked.delete(importId);
    throw e;
  }
}

/** The passes of the learner's finished imports, oldest first, each with its place (`slot`) in the list. */
function read(qc: QueryClient, scope: EntityScope): readonly Row[] {
  if (askedFor !== importsSince()) {
    asked.clear();
    askedFor = importsSince();
  }
  const ids = new Set(mineIn(qc, scope).map((i) => i.id));
  for (const id of ids) if (!asked.has(id)) void load(qc, scope, id).catch(() => undefined);
  return rowsOf(qc.getQueryData(key(scope)))
    .filter((r) => typeof r.importId === 'string' && ids.has(r.importId))
    .sort(
      (a, b) =>
        Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0) ||
        String(a.id).localeCompare(String(b.id)),
    )
    .map((r, i) => ({ ...r, slot: i + 1 }));
}

/** The imported passes; checks read them by slot so each one can be marked as practice. */
export const adapter: EntityAdapter = {
  roots: [
    [...importKeys.all, 'detail'],
    ['lesson', 'entity', 'import-pass'],
  ],
  read,
  async refresh(qc, scope) {
    await Promise.all(mineIn(qc, scope).map((imp) => load(qc, scope, imp.id)));
    return read(qc, scope);
  },
};
