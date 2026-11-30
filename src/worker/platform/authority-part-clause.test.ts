// A tie holds only in a WHERE or ON clause, and an outer join's ON ties only the join's own table.
import { describe, expect, it } from 'vitest';
import { holderPart, presenceHolderPart } from '../modules/scan/repo-scan-checks.ts';
import { codeOf } from './authority-ext-fixtures.ts';
import { buildPart, type GrantPart, readPart, writePart } from './authority-include.ts';
import type { SqlValue } from './db.ts';
import { sealPart } from './repo-capability-token.ts';

const OVERRIDE = 'GRANT_SCOPE_OVERRIDE';
const params = (sql: string): SqlValue[] => [...sql.matchAll(/\?/g)].map((_, i) => `p${i}`);
const lint = (part: GrantPart, holder = false) =>
  codeOf(() => buildPart('g1', 'org_mode', part, { holder, onWrite: () => {} }));
const write = (sql: string, holder = false) => lint(writePart(sql, params(sql)), holder);
const read = (sql: string) => lint(readPart(sql, params(sql)));
const tie = 'org_id = {org} AND mode = {mode}';

describe('a tie in a value or ordering clause does not filter', () => {
  it('refuses a tie or {grant} in SET, RETURNING, a select list, ORDER BY or HAVING', () => {
    for (const sql of [
      `UPDATE broadcasts SET state = ? AND ${tie} AND {grant}`,
      `UPDATE broadcasts SET state = ? AND ${tie} WHERE {grant}`,
      `UPDATE broadcasts SET state = ? WHERE {grant} RETURNING id AND ${tie}`,
      `INSERT INTO broadcasts (id, org_id, mode, state) SELECT ?, {org}, {mode}, ? WHERE {grant} ON CONFLICT(id) DO UPDATE SET state = excluded.state AND broadcasts.org_id = {org} AND broadcasts.mode = {mode}`,
      `UPDATE broadcasts SET state = ? WHERE ${tie} RETURNING id AND {grant}`,
    ])
      expect(write(sql), sql).toBe(OVERRIDE);
    for (const sql of [
      'SELECT p.barcode, 1 AND p.org_id = {org} AND p.mode = {mode} AND 1 FROM passes p',
      'SELECT p.barcode FROM passes p ORDER BY 1 AND p.org_id = {org} AND p.mode = {mode}',
      'SELECT group_concat(p.barcode) FROM passes p HAVING p.org_id = {org} AND p.mode = {mode}',
      'SELECT group_concat(p.barcode) FROM passes p GROUP BY p.template_id HAVING p.org_id = {org} AND p.mode = {mode}',
    ])
      expect(read(sql), sql).toBe(OVERRIDE);
  });

  it('refuses a holder pin in SET', () => {
    expect(
      write('UPDATE registrations SET push_token = ? AND pass_id = {pass} WHERE {grant}', true),
    ).toBe(OVERRIDE);
    expect(
      write('UPDATE registrations SET push_token = ? WHERE pass_id = {pass} AND {grant}', true),
    ).toBeNull();
  });

  it('accepts a SET with AND and OR when the WHERE ties the row', () => {
    expect(
      write(
        `UPDATE broadcasts SET state = CASE WHEN ? OR ? THEN 'a' ELSE 'b' END WHERE ${tie} AND {grant}`,
      ),
    ).toBeNull();
  });
});

describe('an outer join ON ties only its nullable side', () => {
  it('refuses a tie of the preserved side in a LEFT JOIN ON', () => {
    for (const sql of [
      'SELECT p.id FROM passes p LEFT JOIN scans s ON p.org_id = {org} AND p.mode = {mode} AND s.org_id = {org} AND s.mode = {mode}',
      'SELECT r.id FROM registrations r LEFT JOIN passes p ON p.id = r.pass_id AND p.org_id = {org} AND p.mode = {mode}',
    ])
      expect(read(sql), sql).toBe(OVERRIDE);
    expect(
      write(
        'UPDATE broadcasts AS b SET state = ? WHERE {grant} AND EXISTS (SELECT 1 FROM passes c LEFT JOIN passes x ON b.org_id = {org} AND b.mode = {mode})',
      ),
    ).toBe(OVERRIDE);
    expect(
      write(
        `UPDATE broadcasts SET state = ? WHERE ${tie} AND EXISTS (SELECT 1 FROM passes x LEFT JOIN scans s ON {grant})`,
      ),
    ).toBe(OVERRIDE);
  });

  it('accepts ties on the nullable side, as the scan holder reads write them', () => {
    expect(lint(holderPart({ passId: 'p', actionId: 'a', scope: 's' }))).toBeNull();
    expect(lint(presenceHolderPart('p', 's'))).toBeNull();
  });
});

describe('the run-time lint refuses REPLACE and a CTE written without spaces', () => {
  it('refuses INSERT OR REPLACE, REPLACE INTO and UPDATE OR REPLACE', () => {
    for (const sql of [
      'INSERT OR REPLACE INTO broadcasts (id, org_id, mode, state) SELECT ?, {org}, {mode}, ? WHERE {grant}',
      'REPLACE INTO broadcasts (id, org_id, mode, state) SELECT ?, {org}, {mode}, ? WHERE {grant}',
      `UPDATE OR REPLACE broadcasts SET id = ? WHERE ${tie} AND {grant}`,
    ])
      expect(write(sql), sql).toBe(OVERRIDE);
  });

  it('refuses REPLACE on the seal tables, whatever names the key', () => {
    const cols = '(bundle_id, org_id, kek_version, iv, wrapped_dek, ciphertext)';
    for (const sql of [
      `INSERT OR REPLACE INTO bundle_token_seals ${cols} SELECT ?, {org}, ?, ?, ?, ? WHERE {grant}`,
      'INSERT OR REPLACE INTO join_link_seals (link_id, org_id, kek_version, iv, wrapped_dek, ciphertext) SELECT ?, {org}, ?, ?, ?, ? WHERE {grant}',
      `INSERT OR REPLACE INTO bundle_token_seals ${cols} SELECT p.id, {org}, ?, ?, ?, ? FROM passes p WHERE p.org_id = {org} AND p.mode = {mode} AND {grant}`,
    ])
      expect(write(sql), sql).toBe(OVERRIDE);
  });

  it('refuses rowid, oid and _rowid_ in a write part', () => {
    const own = 'FROM passes t WHERE t.id = ? AND t.org_id = {org} AND t.mode = {mode} AND {grant}';
    for (const sql of [
      `INSERT OR REPLACE INTO pass_token_seals (rowid, pass_id, org_id, kek_version, iv, wrapped_dek, ciphertext) SELECT ?, t.id, {org}, ?, ?, ?, ? ${own}`,
      `INSERT OR REPLACE INTO bundle_token_seals (oid, bundle_id, org_id, kek_version, iv, wrapped_dek, ciphertext) SELECT ?, b.id, {org}, ?, ?, ?, ? FROM bundles b WHERE b.id = ? AND b.org_id = {org} AND b.mode = {mode} AND {grant}`,
      `INSERT INTO pass_token_seals (_rowid_, pass_id, org_id, kek_version, iv, wrapped_dek, ciphertext) SELECT ?, t.id, {org}, ?, ?, ?, ? ${own} ON CONFLICT DO UPDATE SET ciphertext = excluded.ciphertext WHERE pass_token_seals.org_id = {org}`,
      `UPDATE broadcasts SET rowid = ? WHERE ${tie} AND {grant}`,
    ])
      expect(write(sql), sql).toBe(OVERRIDE);
  });

  it('accepts the seal upsert and its guard, tenant and holder', () => {
    const seal = {
      kekVersion: 1,
      iv: new Uint8Array(),
      wrappedDek: new Uint8Array(),
      ciphertext: new Uint8Array(),
    };
    for (const purpose of ['pass', 'bundle', 'apple-auth', 'join'] as const)
      for (const part of sealPart(purpose, 'id', 'mac', seal))
        expect(lint(part), purpose).toBeNull();
    for (const part of sealPart('pass', 'id', 'mac', seal, { holder: true }))
      expect(lint(part, true)).toBeNull();
  });

  it('refuses a CTE that shadows a table with )AS(', () => {
    expect(
      read(
        'WITH passes(id, org_id)AS(SELECT ?, 1) SELECT p.id FROM passes p WHERE p.org_id = {org}',
      ),
    ).toBe(OVERRIDE);
  });
});
