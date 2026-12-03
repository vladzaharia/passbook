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

describe("a catalog version's status is set by the publish purpose only", () => {
  it('save edits the draft document but cannot publish it', async () => {
    const { s, route } = await setupGrant('catalog-status');
    const principal = {
      kind: 'platform',
      userId: s.admin.id,
      sessionIdHash: await sha256Hex(s.adminSession.cookieValue),
    } as const;
    const seed = grant(route, { purpose: 'platform.catalog.save', principal });
    seed.insertSelect('catalog_versions', ['version', 'status', 'created_at'], [9002, 'draft', 1], {
      from: { table: 'catalog_versions', where: { version: 1 }, copy: { doc_json: 'doc_json' } },
    });
    await seed.commit();
    const read = () =>
      all<{ status: string; published_at: number | null; doc_json: string }>(
        db,
        'SELECT status, published_at, doc_json FROM catalog_versions WHERE version = 9002',
      );
    const before = await read();
    expect(before[0]?.status).toBe('draft');

    const save = grant(route, { purpose: 'platform.catalog.save', principal });
    for (const set of [{ status: 'published' }, { published_at: 5 }])
      expect(codeOf(() => save.update('catalog_versions', { set, where: { version: 9002 } }))).toBe(
        'GRANT_SCOPE_OVERRIDE',
      );
    save.update('catalog_versions', { set: { doc_json: '{"rev":2}' }, where: { version: 9002 } });
    await save.commit();
    expect(await read()).toEqual([{ ...before[0], doc_json: '{"rev":2}' }]);

    const publish = grant(route, { purpose: 'platform.catalog.publish', principal });
    publish.update('catalog_versions', {
      set: { status: 'published', published_at: 7 },
      where: { version: 9002, status: 'draft' },
    });
    await publish.commit();
    expect((await read())[0]).toMatchObject({ status: 'published', published_at: 7 });
  });
});
