import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../platform/log.ts';
import type { TenantPassWrite } from './http.ts';
import { readPassViews } from './repo-views.ts';

vi.mock('./repo-authority.ts', () => ({
  tenantPassAuthoritySql: () => '1 = 1',
  tenantPassAuthorityParams: () => [],
}));

const { listEligibleReleases } = await import('../templates/repo-eligible.ts');

function logSpy() {
  const warn = vi.fn();
  const log = { warn, debug: vi.fn(), info: vi.fn(), error: vi.fn(), child: () => log };
  return { warn, log: log as unknown as Logger };
}

const dbOf = (row: unknown, rows: unknown[] = []) =>
  ({
    prepare: () => ({
      bind: () => ({ first: async () => row, all: async () => ({ results: rows }) }),
    }),
  }) as unknown as D1Database;

describe('stored JSON that no longer parses', () => {
  it('reads a corrupt saved-views list as empty, keeping the revision, and logs the code', async () => {
    const { log, warn } = logSpy();
    const result = await readPassViews(dbOf({ items: '{oops', revision: 4 }), 'o1', 'live', log);
    expect(result).toEqual({ items: [], revision: 4 });
    expect(warn).toHaveBeenCalledWith('json_column.corrupt', {
      column: 'pass_views.items',
      code: 'JSON_COLUMN_CORRUPT',
    });
  });

  it.each(['{oops', '[]'])(
    'lists a release with a manifest %s as no check-in and no rule',
    async (manifest) => {
      const { log, warn } = logSpy();
      const row = {
        templateId: 't1',
        name: 'Card',
        templateOrgId: null,
        origin: 'baked',
        releaseId: 'r1',
        releaseGeneration: 1,
        version: '1',
        candidateHash: 'a'.repeat(64),
        manifest,
      };
      const result = await listEligibleReleases(
        dbOf(null, [row]),
        { orgId: 'o1', mode: 'live', provider: 'apple', limit: 10 } as never,
        {} as TenantPassWrite,
        0,
        log,
      );
      expect(result.items).toEqual([
        expect.objectContaining({ templateId: 't1', supportsCheckIn: false, rule: null }),
      ]);
      expect(result.items[0]).not.toHaveProperty('manifest');
      if (manifest === '{oops')
        expect(warn).toHaveBeenCalledWith('json_column.corrupt', {
          column: 'template_versions.manifest',
          code: 'JSON_COLUMN_CORRUPT',
        });
    },
  );
});
