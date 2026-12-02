import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { renderSet, scalarFrom } from './authority-expr.ts';
import type { SqlValue } from './db.ts';

const code = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (e) {
    return (e as { code: string }).code;
  }
  return null;
};

describe('scalarFrom allow-list', () => {
  it('allows the listed pair and renders a scoped subquery', () => {
    const params: SqlValue[] = [];
    const sql = renderSet('c', scalarFrom('scan_staff', 'auth_epoch', 's1', 'o1'), params);
    expect(sql).toContain('FROM scan_staff WHERE id = ? AND org_id = ?');
    expect(params).toEqual(['s1', 'o1']);
  });

  it('refuses another table, another column and inherited property names', () => {
    for (const [table, column] of [
      ['users', 'auth_epoch'],
      ['scan_staff', 'pin_hash'],
      ['constructor', 'auth_epoch'],
      ['__proto__', 'auth_epoch'],
      ['toString', 'length'],
    ] as const)
      expect(code(() => scalarFrom(table, column, 's1', 'o1'))).toBe('GRANT_BAD_IDENTIFIER');
  });

  it('refuses a hand-built expression that names a table outside the list', () => {
    const forged = Object.assign(scalarFrom('scan_staff', 'auth_epoch', 's1', 'o1'), {
      from: { table: 'users', column: 'email', orgId: 'o1' },
    });
    expect(code(() => renderSet('c', forged, []))).toBe('GRANT_BAD_IDENTIFIER');
  });

  it('reads NULL for a missing row, which a NOT NULL epoch column refuses', async () => {
    const params: SqlValue[] = [];
    const sql = renderSet('c', scalarFrom('scan_staff', 'auth_epoch', 'nope', 'o1'), params);
    const row = await env.DB.prepare(`SELECT ${sql.replace(/^c = /, '')} AS v`)
      .bind(...params)
      .first<{ v: number | null }>();
    expect(row?.v).toBeNull();
  });
});
