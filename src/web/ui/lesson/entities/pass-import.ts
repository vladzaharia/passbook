import type { QueryClient } from '@tanstack/react-query';
import type { PassImportDto } from '../../../../shared/contracts/pass-imports.ts';
import { importKeys } from '../../../admin/passes/import/api.ts';
import type { EntityAdapter, EntityScope } from '../adapter.ts';
import type { Row } from '../evaluate.ts';

const CLOCK_SKEW_MS = 60_000;
let since = 0;
/** Imports made before the lesson started are not its own; a resumed lesson admits all (the server still checks). */
export const startImports = (resume: boolean | undefined) => {
  since = resume ? 0 : Date.now() - CLOCK_SKEW_MS;
};
export const importsSince = () => since;

/** The Test imports of this organization that the open pages hold, made since the lesson started. */
export function ownImports(qc: QueryClient, scope: EntityScope): readonly PassImportDto[] {
  return qc
    .getQueriesData<PassImportDto>({ queryKey: [...importKeys.all, 'detail'] })
    .filter(([key]) => key[4] === scope.orgId && key[5] === 'test')
    .flatMap(([, data]) => (data ? [data] : []))
    .filter((imp) => Number(imp.createdAt) >= since)
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
}

const rowOf = (imp: PassImportDto): Row => ({
  id: imp.id,
  state: imp.state,
  undone: imp.undo?.state === 'done',
  created: imp.progress?.created ?? 0,
});

/** Imports the learner started in Test: read from the wizard's own cached detail, never fetched. */
export const adapter: EntityAdapter = {
  roots: [[...importKeys.all, 'detail']],
  read: (qc, scope) => ownImports(qc, scope).map(rowOf),
  refresh: async (qc, scope) => ownImports(qc, scope).map(rowOf),
};
