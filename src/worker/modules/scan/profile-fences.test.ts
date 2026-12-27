import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { hashOf, LIST } from './offline-test-fixtures.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

describe('other entry paths', () => {
  it('omits required passes from full and delta lists and records the offline refusal', async () => {
    const { kit, db, tpl, pass, body } = await fixture(true);
    const scanner = await kit.scanner({ templateIds: [tpl], mode: 'test', settings: LIST });
    const ordinary = await kit.scanPass(tpl, {}, { mode: 'test' });
    const protectedHash = await hashOf(body.input.code);
    for (const suffix of ['', '?since=0']) {
      const res = await kit.get(scanner.headers, `/roster${suffix}`);
      expect(res.status).toBe(200);
      const roster = await res.json<{ entries: { h: string }[] }>();
      const hashes = roster.entries.map((e) => e.h);
      expect(hashes).not.toContain(protectedHash);
      expect(hashes).toContain(await hashOf(ordinary.scanCode ?? ''));
    }
    const read = {
      ...body.input,
      idempotencyKey: key(),
      door: 'unverified',
      clientTs: kit.clock.now(),
    };
    const res = await kit.post(scanner.headers, '/batch', { items: [read] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      items: [{ conflict: true, outcome: { kind: 'refused', card: null, scanId: null } }],
    });
    expect(
      await first(db, 'SELECT scan_id,outcome FROM scan_offline_reads WHERE idempotency_key=?', [
        read.idempotencyKey,
      ]),
    ).toEqual({ scan_id: null, outcome: 'refused' });
    expect(await first(db, 'SELECT id FROM scans WHERE pass_id=?', [pass.id])).toBeNull();
    expect(await first(db, 'SELECT pass_id FROM scan_gates WHERE pass_id=?', [pass.id])).toBeNull();
  });

  it('refuses a new required pin on a pass already eligible for an unexpired list', async () => {
    const { kit, db, tpl, pass, ctx } = await fixture(false);
    const scanner = await kit.scanner({ templateIds: [tpl], mode: 'test', settings: LIST });
    expect((await kit.get(scanner.headers, '/roster')).status).toBe(200);
    const pin = () =>
      run(
        db,
        `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,
      policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at)
      SELECT ?,org_id,mode,pass_id,release_id,policy_id,policy_version,?,'check_in',1,ask_at,terms_json,?
      FROM pass_profile_policies WHERE pass_id=? AND required=0`,
        [ctx.ids.id(), ctx.ids.id(), ctx.clock.now(), pass.id],
      );
    await expect(pin()).rejects.toThrow(/offline list still active/);
    expect(await first(db, 'SELECT profile_required FROM passes WHERE id=?', [pass.id])).toEqual({
      profile_required: 0,
    });
  });

  it('blocks direct success and a legacy finalizer outside the admission grant', async () => {
    const { ctx, db, pass, scanner } = await fixture(true);
    const id = ctx.ids.id();
    const insert = (state: 'pending' | 'done') =>
      run(
        db,
        `INSERT INTO scans
      (id,org_id,mode,pass_id,scanner_id,actor_type,actor_id,actor_key,idempotency_key,
      request_hash,method,state,outcome,action_id,action_kind,at)
      VALUES (?,?,'test',?,?,'scanner',?,?,?,?,'manual',?,?,'check_in','check_in',?)`,
        [
          id,
          pass.orgId,
          pass.id,
          scanner.id,
          scanner.id,
          `s:${scanner.id}`,
          key(),
          'untrusted',
          state,
          state === 'done' ? 'ok' : null,
          ctx.clock.now(),
        ],
      );
    await expect(insert('done')).rejects.toThrow(/protected scan needs a pending claim/);
    await insert('pending');
    await expect(
      run(db, "UPDATE scans SET state='done',outcome='ok' WHERE id=?", [id]),
    ).rejects.toThrow(/protected scan requires a matching admission/);
    expect(await first(db, 'SELECT state,outcome FROM scans WHERE id=?', [id])).toEqual({
      state: 'pending',
      outcome: null,
    });
  });
});
