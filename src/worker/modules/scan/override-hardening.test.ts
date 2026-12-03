import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { grant } from '../../platform/authority.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { checkCaps } from './override-caps.ts';
import { bk, fixture, opened, rowOf, setupOverrides } from './override-test-fixtures.ts';
import { advanceOverride, capChecks, OVERRIDE_TABLES } from './repo-override-grant.ts';
import { ORIGIN } from './test-kit.ts';

beforeAll(setupOverrides);

type Fx = Awaited<ReturnType<typeof fixture>>;

let mail: { to: string; subject?: string; text?: string; html?: string }[] = [];
function captureMail(): void {
  mail = [];
  const send = async (m: (typeof mail)[number]) => {
    mail.push(m);
    return { messageId: `m-${mail.length}` };
  };
  Object.assign(bk.kit.env, { EMAIL: { send } as unknown as AppEnv['EMAIL'] });
}

async function granted(f: Fx): Promise<string> {
  const o = await opened(f);
  const res = await f.confirm(o.challenge, await f.tap());
  expect(res.status, await res.clone().text()).toBe(200);
  return o.challenge;
}

/** The actor `checkCaps` reads: only the org, mode and clock matter. */
const actorOf = () => ({ orgId: bk.kit.org.id, mode: 'live' }) as Parameters<typeof checkCaps>[1];

async function setFactor(id: string, factor: string): Promise<void> {
  await run(bk.db, 'UPDATE scan_overrides SET factor = ? WHERE id = ?', [factor, id]);
}

describe('H1: a static credential is not reusable on one device', () => {
  it('refuses the fourth static-factor grant of a Manager on a device within the hour', async () => {
    const f = await fixture();
    for (let i = 0; i < 3; i += 1) await setFactor(await granted(f), 'static');
    const row = await first<{ approver_staff_id: string }>(
      bk.db,
      'SELECT approver_staff_id FROM scan_overrides ORDER BY rowid DESC',
      [],
    );
    await expect(
      checkCaps(bk.kit.ctx, actorOf(), f.approver.id, 20, f.device.id, 'static'),
    ).rejects.toMatchObject({ code: 'OVERRIDE_FACTOR' });
    // Secure NFC and rolling codes are not capped.
    await expect(
      checkCaps(bk.kit.ctx, actorOf(), f.approver.id, 20, f.device.id, 'secure-nfc'),
    ).resolves.toBeUndefined();
    expect(row?.approver_staff_id).toBe(f.approver.id);
  });

  it('counts inside the grant batch: a static grant over the cap writes nothing', async () => {
    const f = await fixture();
    for (let i = 0; i < 3; i += 1) await setFactor(await granted(f), 'static');
    const o = await opened(f);
    const device = await first<{ credential_epoch: number }>(
      bk.db,
      'SELECT credential_epoch FROM scanners WHERE id = ?',
      [f.device.id],
    );
    const now = bk.kit.clock.now();
    const step = (factor: 'static' | 'secure-nfc', id: string) => {
      const g = grant(bk.kit.ctx, {
        purpose: 'org_mode.scan.override.confirm',
        principal: {
          kind: 'scanner',
          scannerId: f.device.id,
          credentialEpoch: device?.credential_epoch ?? 0,
        },
        checks: capChecks({
          orgId: bk.kit.org.id,
          approverId: f.approver.id,
          scannerId: f.device.id,
          factor,
          budget: 20,
          since: now - 3_600_000,
        }),
        codes: { config: 'OVERRIDE_LIMIT', limit: 'OVERRIDE_FACTOR' },
        tables: [...OVERRIDE_TABLES],
      });
      advanceOverride(g, {
        id,
        from: 'open',
        to: 'granted',
        approverStaffId: f.approver.id,
        approverBadgeId: 'x',
        approverAuthEpoch: 0,
        factor,
        pinExpiresAt: null,
        pinKind: 'none',
        decidedLevel: 'high',
        configRevision: 1,
        now,
        grantMs: 60_000,
      });
      return g.commit().then(
        () => 'ok',
        (e: { code?: string }) => e.code ?? 'error',
      );
    };
    expect(await step('static', o.challenge)).toBe('OVERRIDE_FACTOR');
    expect((await rowOf(o.challenge))?.state).toBe('open');
  });
});

describe('H1: the Manager gets a receipt, with no code or PIN in it', () => {
  it('mails the pass holder what was approved', async () => {
    captureMail();
    const f = await fixture();
    await granted(f);
    expect(mail).toHaveLength(1);
    expect(mail[0]?.to).toBe('badge@example.com');
    const text = JSON.stringify(mail[0]);
    expect(text).toContain('Not me');
    expect(text).not.toContain(f.act.input.code);
  });
});

describe('H1: Not me ends the badge link and tells the admins', () => {
  it('ends the link, voids the grant and mails; another user gets not found', async () => {
    captureMail();
    const f = await fixture();
    const id = await granted(f);
    mail = [];
    const receipt = await first<{ pass_id: string; badge: string }>(
      bk.db,
      `SELECT b.pass_id, b.id AS badge FROM scan_overrides o
       JOIN scan_staff_badges b ON b.id = o.approver_badge_id WHERE o.id = ?`,
      [id],
    );
    const owner = await makeUser(bk.kit.fx, { primaryEmail: `owner-${id}@example.com` });
    const other = await makeUser(bk.kit.fx, { primaryEmail: `other-${id}@example.com` });
    await run(bk.db, 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [
      owner.id,
      receipt?.pass_id ?? '',
    ]);
    const fake = fakeAuth(ORIGIN);
    fake.bindSessions(bk.db, bk.kit.clock);
    const app = createApp({ stores: fake.stores, clock: bk.kit.clock });
    const call = (userId: string) =>
      app.request(
        `${ORIGIN}/api/v1/me/approvals/${id}/not-me`,
        {
          method: 'POST',
          headers: {
            ...fake.session({ userId, roles: ['user'], authTime: bk.kit.clock.now() }),
            'content-type': 'application/json',
          },
          body: '{}',
        },
        bk.kit.env,
      );
    expect((await call(other.id)).status).toBe(404);
    expect(
      await first(bk.db, 'SELECT ended_at FROM scan_staff_badges WHERE id = ?', [
        receipt?.badge ?? '',
      ]),
    ).toEqual({ ended_at: null });
    const res = await call(owner.id);
    expect(res.status, await res.clone().text()).toBe(200);
    const ended = await first<{ ended_at: number | null }>(
      bk.db,
      'SELECT ended_at FROM scan_staff_badges WHERE id = ?',
      [receipt?.badge ?? ''],
    );
    expect(ended?.ended_at).not.toBeNull();
    expect(
      (
        await first<{ disowned_at: number | null }>(
          bk.db,
          'SELECT disowned_at FROM scan_overrides WHERE id = ?',
          [id],
        )
      )?.disowned_at,
    ).not.toBeNull();
    // The epoch bump voids the unspent grant.
    const act = await bk.kit.post(f.device.headers, '/actions', {
      ...f.act,
      idempotencyKey: `k-${id}`,
      approval: { overrideId: id },
    });
    expect(act.status).toBe(409);
    expect(mail.length).toBeGreaterThan(0);
    expect((await call(owner.id)).status).toBe(200);
  });
});

describe('M1: the grant binds the action that is committed', () => {
  it('another pass is refused and the grant stays unspent', async () => {
    const f = await fixture();
    const id = await granted(f);
    const otherPass = await bk.kit.scanPass(
      (
        await first<{ id: string }>(
          bk.db,
          'SELECT template_id AS id FROM passes ORDER BY rowid DESC',
          [],
        )
      )?.id ?? '',
      { tier: 'Silver' },
    );
    const res = await bk.kit.post(f.device.headers, '/actions', {
      ...f.act,
      input: { code: otherPass.scanCode ?? '', method: 'camera' },
      idempotencyKey: `m1-${id}`,
      approval: { overrideId: id },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'APPROVAL_GRANT_INVALID' });
    expect((await rowOf(id))?.state).toBe('granted');
    expect(
      await all(bk.db, 'SELECT id FROM scans WHERE approved_by IS NOT NULL AND scanner_id = ?', [
        f.device.id,
      ]),
    ).toEqual([]);
  });
});

describe('L7: the read step refuses a PIN it would ignore', () => {
  it('rejects a body with read and pin', async () => {
    const f = await fixture();
    const o = await opened(f);
    const res = await bk.kit.post(f.device.headers, `/approvals/override/${o.challenge}`, {
      read: await f.tap(),
      pin: '123456',
    });
    expect(res.status).toBe(400);
    expect((await rowOf(o.challenge))?.state).toBe('open');
  });
});
