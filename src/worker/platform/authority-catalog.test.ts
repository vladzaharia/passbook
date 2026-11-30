import { describe, expect, it } from 'vitest';
import { grant } from './authority.ts';
import { codeOf, db } from './authority-ext-fixtures.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { all } from './db.ts';
import { sha256Hex } from './ids.ts';

describe('catalog tables take inserts and deletes under their purposes only', () => {
  it('save inserts, copies and deletes; another purpose is refused', async () => {
    const { s, route } = await setupGrant('catalog-rows');
    const principal = {
      kind: 'platform',
      userId: s.admin.id,
      sessionIdHash: await sha256Hex(s.adminSession.cookieValue),
    } as const;
    const g = grant(route, { purpose: 'platform.catalog.save', principal });
    g.insertSelect('catalog_versions', ['version', 'status', 'created_at'], [9001, 'draft', 1], {
      from: { table: 'catalog_versions', where: { version: 1 }, copy: { doc_json: 'doc_json' } },
    });
    g.insertSelect('catalog_switches', ['version'], [9001], {
      from: {
        table: 'catalog_switches',
        where: { version: 1 },
        copy: { key: 'key', value: 'value' },
      },
    });
    g.delete('catalog_switches', { where: { version: 9001 } });
    g.insertSelect('catalog_switches', ['version', 'key', 'value'], [9001, 'k', '1']);
    await g.commit();
    const rows = await all<{ key: string }>(
      db,
      'SELECT key FROM catalog_switches WHERE version = 9001',
    );
    expect(rows).toEqual([{ key: 'k' }]);

    const other = grant(route, { purpose: 'platform.user.disable', principal });
    expect(codeOf(() => other.delete('catalog_switches', { where: { version: 9001 } }))).toBe(
      'GRANT_TABLE_NOT_ALLOWED',
    );
    expect(
      codeOf(() =>
        other.insertSelect('catalog_switches', ['version', 'key', 'value'], [9001, 'x', '1']),
      ),
    ).toBe('GRANT_TABLE_NOT_ALLOWED');
  });
});
