import { describe, expect, it } from 'vitest';
import { makeOrg, makePass } from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { codeOf, count, db } from './authority-ext-fixtures.ts';
import { builtOf } from './authority-granted.ts';
import { writePart } from './authority-include.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { run } from './db.ts';

const TABLES = ['scan_help_requests'];

async function approved(
  s: Awaited<ReturnType<typeof setupGrant>>['s'],
  at: { orgId?: string; mode?: string; passId?: string } = {},
): Promise<string> {
  const id = s.f.ids.id();
  const now = s.f.clock.now();
  await run(
    db,
    `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, state,
       pass_id, raised_at, expires_at, grant_expires_at, idempotency_key, version)
     VALUES (?, ?, ?, ?, ?, 'approval', 'act', 'manager', 'approved', ?, ?, ?, ?, ?, 1)`,
    [
      id,
      at.orgId ?? s.org.id,
      at.mode ?? 'live',
      s.scanningSessionId,
      s.scannerId,
      at.passId ?? s.pass.id,
      now,
      now + 60_000,
      now + 60_000,
      s.f.ids.token(),
    ],
  );
  return id;
}

const row = (id: string) =>
  db
    .prepare('SELECT state, used_scan_id, version FROM scan_help_requests WHERE id = ?')
    .bind(id)
    .first<{ state: string; used_scan_id: string | null; version: number }>();

describe('Grant.spendHelpGrant', () => {
  it('is fenced by the grant row, its org and mode, and writes no feed row', async () => {
    const { s, route, member } = await setupGrant('help-spend-fenced');
    const id = await approved(s);
    const feed = () =>
      count('SELECT count(*) AS n FROM event_feed WHERE help_request_id = ?', [id]);
    const before = await feed();
    const g = grant(route, { purpose: 'org_mode.test.help', principal: member(), tables: TABLES });
    const w = g.spendHelpGrant({ requestId: id, scanId: 'scan-1', passId: s.pass.id, now: 5 });
    const built = builtOf(w);
    expect(built.sql).toContain('main.authority_grants ag WHERE ag.id = ?');
    expect(built.params.filter((p) => p === g.id)).toHaveLength(5);
    await g.commit();
    expect(await row(id)).toEqual({ state: 'used', used_scan_id: 'scan-1', version: 2 });
    expect(await feed()).toBe(before);
  });

  it('spends once: a second spend leaves the first scan on the request', async () => {
    const { s, route, member } = await setupGrant('help-spend-once');
    const id = await approved(s);
    for (const scanId of ['scan-a', 'scan-b']) {
      const g = grant(route, {
        purpose: 'org_mode.test.help',
        principal: member(),
        tables: TABLES,
      });
      g.spendHelpGrant({ requestId: id, scanId, passId: s.pass.id, now: 5 });
      await g.commit();
    }
    expect(await row(id)).toEqual({ state: 'used', used_scan_id: 'scan-a', version: 2 });
  });

  it("refuses another org's or mode's request, a foreign pass and a grant without a mode", async () => {
    const { s, route, member } = await setupGrant('help-spend-tenant');
    const other = await makeOrg(s.f);
    const otherPass = await makePass(s.f, { orgId: other.id, template: s.template.resolved });
    const foreign = await approved(s, { orgId: other.id, passId: otherPass.id });
    const testMode = await approved(s, { mode: 'test' });
    const wrongPass = await approved(s, { passId: otherPass.id });
    const g = grant(route, { purpose: 'org_mode.test.help', principal: member(), tables: TABLES });
    g.spendHelpGrant({ requestId: foreign, scanId: 'x', passId: otherPass.id, now: 5 });
    g.spendHelpGrant({ requestId: testMode, scanId: 'x', passId: s.pass.id, now: 5 });
    g.spendHelpGrant({ requestId: wrongPass, scanId: 'x', passId: otherPass.id, now: 5 });
    await g.commit();
    for (const id of [foreign, testMode, wrongPass])
      expect((await row(id))?.state).toBe('approved');

    const spend = { requestId: foreign, scanId: 'x', passId: s.pass.id, now: 5 };
    const orgOnly = grant(route, {
      purpose: 'org.test.help',
      principal: member({ mode: undefined }),
      tables: TABLES,
    });
    expect(codeOf(() => orgOnly.spendHelpGrant(spend))).toBe('GRANT_SCOPE_OVERRIDE');
    const unlisted = grant(route, {
      purpose: 'org_mode.test.help',
      principal: member(),
      tables: ['counters'],
    });
    expect(codeOf(() => unlisted.spendHelpGrant(spend))).toBe('GRANT_TABLE_NOT_ALLOWED');
  });

  it('leaves the table closed to raw parts', async () => {
    const { route, member } = await setupGrant('help-spend-part');
    const g = grant(route, { purpose: 'org_mode.test.help', principal: member(), tables: TABLES });
    const part = writePart(
      "UPDATE scan_help_requests SET state = 'used' WHERE org_id = {org} AND mode = {mode} AND {grant}",
    );
    expect(codeOf(() => g.include(part))).toBe('GRANT_UNGUARDED_TABLE');
  });
});
