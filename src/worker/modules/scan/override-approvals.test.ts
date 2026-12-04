import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth, makeUser } from '../../../../test/helpers/index.ts';
import { MyApprovalSchema, MyApprovalsSchema } from '../../../shared/contracts/my-approvals.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { mailOverrideReceipt } from './override-receipt.ts';
import { bk, fixture, opened, setupOverrides } from './override-test-fixtures.ts';
import { approvalsOfOwner } from './repo-approvals.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

vi.mock('./override-pin.ts', () => ({ verifyOverridePin: async () => undefined }));

beforeAll(setupOverrides);

type Fx = Awaited<ReturnType<typeof fixture>>;

const mail: { to: string; subject?: string; text?: string; html?: string }[] = [];
function captureMail(): void {
  mail.length = 0;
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

function meApi() {
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(bk.db, bk.kit.clock);
  const app = createApp({ stores: fake.stores, clock: bk.kit.clock });
  const call = (userId: string, path: string, method = 'GET') =>
    app.request(
      `${ORIGIN}/api/v1/me/approvals${path}`,
      {
        method,
        headers: {
          ...fake.session({ userId, roles: ['user'], authTime: bk.kit.clock.now() }),
          'content-type': 'application/json',
        },
        ...(method === 'POST' ? { body: '{}' } : {}),
      },
      bk.kit.env,
    );
  return { fake, app, call };
}

const setLevel = (value: string) =>
  run(
    bk.db,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.approve', ?, 1)",
    [`org:${bk.kit.org.id}`, JSON.stringify(value)],
  );

describe('N1: the holder lists the approvals made with their badge', () => {
  it('lists granted, then disowned, with the requester and the device', async () => {
    captureMail();
    const f = await fixture();
    const id = await granted(f);
    const { call } = meApi();
    const res = await call(f.owner.id, '');
    expect(res.status, await res.clone().text()).toBe(200);
    const list = MyApprovalsSchema.parse(await res.json());
    const row = list.items.find((i) => i.id === id);
    expect(row).toMatchObject({ state: 'granted', requester: f.requester.name });
    expect(row?.device.length).toBeGreaterThan(0);
    expect(JSON.stringify(list)).not.toContain(f.act.input.code);
    expect((await call(f.owner.id, `/${id}/not-me`, 'POST')).status).toBe(200);
    const after = MyApprovalsSchema.parse(await (await call(f.owner.id, '')).json());
    expect(after.items.find((i) => i.id === id)?.state).toBe('disowned');
    const other = MyApprovalsSchema.parse(
      await (await call((await fixture()).owner.id, '')).json(),
    );
    expect(other.items.find((i) => i.id === id)).toBeUndefined();
  });

  it('opens one approval by id, beyond the newest, and another holder gets 404', async () => {
    captureMail();
    const f = await fixture();
    const id = await granted(f);
    bk.kit.clock.advance(1000);
    await granted(f);
    const newest = await approvalsOfOwner(bk.db, f.owner.id, 1);
    expect(newest.map((r) => r.id)).not.toContain(id);
    const { call } = meApi();
    const res = await call(f.owner.id, `/${id}`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(MyApprovalSchema.parse(await res.json())).toMatchObject({ id, state: 'granted' });
    const other = await call((await fixture()).owner.id, `/${id}`);
    expect(other.status).toBe(404);
  });

  it('logs a stable code when the receipt is skipped for want of an address', async () => {
    await setLevel('low');
    const f = await fixture('manager', { unreachable: true });
    const o = await opened(f);
    const res = await f.confirm(o.challenge, await f.tap());
    expect(res.status, await res.clone().text()).toBe(200);
    const info = vi.fn();
    await mailOverrideReceipt({ ...bk.kit.ctx, log: { ...bk.kit.ctx.log, info } }, o.challenge);
    expect(info).toHaveBeenCalledWith('scan.override_receipt', {
      orgId: bk.kit.org.id,
      code: 'OVERRIDE_RECEIPT_NO_EMAIL',
    });
  });

  it('the receipt mail links to the approval page and names the requester', async () => {
    captureMail();
    const f = await fixture();
    const id = await granted(f);
    await vi.waitFor(() => expect(mail).toHaveLength(1));
    const text = JSON.stringify(mail[0]);
    expect(text).toContain(`/account/approvals/${id}`);
    expect(text).toContain(f.requester.name);
  });
});

describe('N5: a caller that is not a session gets 401', () => {
  it('answers problem+json 401 to an API key', async () => {
    const { app, fake } = meApi();
    const res = await app.request(
      `${ORIGIN}/api/v1/me/approvals/x/not-me`,
      {
        method: 'POST',
        headers: { ...fake.apiKey({ orgId: bk.kit.org.id }), 'content-type': 'application/json' },
        body: '{}',
      },
      bk.kit.env,
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('problem+json');
  });
});

describe('N4: Not me clears the badge PIN and blocks the same pass until its code changes', () => {
  it('clears the PIN, marks the link and refuses to link the pass again', async () => {
    captureMail();
    const f = await fixture();
    await run(
      bk.db,
      "UPDATE scan_staff SET badge_pin_hash = 'h', badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?",
      [f.approver.id],
    );
    const id = await granted(f);
    mail.length = 0;
    const { call } = meApi();
    expect((await call(f.owner.id, `/${id}/not-me`, 'POST')).status).toBe(200);
    expect(
      await first(bk.db, 'SELECT badge_pin_hash, badge_pin_set_at FROM scan_staff WHERE id = ?', [
        f.approver.id,
      ]),
    ).toEqual({ badge_pin_hash: null, badge_pin_set_at: null });
    expect(
      (
        await first<{ disowned_at: number | null }>(
          bk.db,
          'SELECT disowned_at FROM scan_staff_badges WHERE pass_id = ? ORDER BY rowid DESC',
          [f.badgePass.id],
        )
      )?.disowned_at,
    ).not.toBeNull();
    const adminId = (await makeUser(bk.kit.fx, { primaryEmail: `boss-${id}@org.test` })).id;
    await grantScanMembership(bk.kit.fx, bk.kit.org.id, adminId);
    const { fake, app } = meApi();
    const link = async () => {
      const res = await app.request(
        `${ORIGIN}/api/v1/scan-staff/${f.approver.id}/badges?orgId=${bk.kit.org.id}`,
        {
          method: 'POST',
          headers: {
            ...fake.session({ userId: adminId, roles: ['user'], authTime: bk.kit.clock.now() }),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ passId: f.badgePass.id, acceptedTags: [] }),
        },
        bk.kit.env,
      );
      return ((await res.json()) as { code?: string }).code;
    };
    expect(await link()).toBe('BADGE_PASS_DISOWNED');
    await vi.waitFor(() => expect(mail.length).toBeGreaterThan(0));
    expect(JSON.stringify(mail)).toContain('rotate the pass code');
    expect(JSON.stringify(mail)).toContain('unlink them');
    // Once the pass code is not the one disowned, the block lifts.
    await run(bk.db, "UPDATE scan_staff_badges SET disowned_code_hash = 'old' WHERE pass_id = ?", [
      f.badgePass.id,
    ]);
    expect(await link()).not.toBe('BADGE_PASS_DISOWNED');
  });
});

describe('N2: a static factor needs a pass that can send a receipt', () => {
  it('refuses a code read when the pass has no holder email, and still takes Secure NFC', async () => {
    await setLevel('low');
    const f = await fixture('manager', { unreachable: true });
    const o = await opened(f);
    const code = f.badgePass.scanCode ?? '';
    const res = await f.confirm(o.challenge, { code, method: 'camera' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED' });
    const nfc = await f.confirm(o.challenge, await f.tap());
    expect(nfc.status, await nfc.clone().text()).toBe(200);
  });
});

describe('L2: the PIN step fences the badge pass', () => {
  it('refuses a grant when the pass credential changed after the read', async () => {
    const f = await fixture();
    const o = await opened(f);
    const row = await first<{ credential_generation: number; lifecycle_generation: number }>(
      bk.db,
      'SELECT credential_generation, lifecycle_generation FROM passes WHERE id = ?',
      [f.badgePass.id],
    );
    const badge = await first<{ id: string }>(
      bk.db,
      'SELECT id FROM scan_staff_badges WHERE pass_id = ? AND ended_at IS NULL',
      [f.badgePass.id],
    );
    await run(
      bk.db,
      `UPDATE scan_overrides SET state = 'pin', pin_expires_at = ?, approver_staff_id = ?, approver_badge_id = ?,
         approver_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), approver_pass_id = ?,
         approver_credential_gen = ?, approver_lifecycle_gen = ?, factor = 'secure-nfc' WHERE id = ?`,
      [
        bk.kit.clock.now() + 60_000,
        f.approver.id,
        badge?.id ?? '',
        f.approver.id,
        f.badgePass.id,
        row?.credential_generation ?? 0,
        row?.lifecycle_generation ?? 0,
        o.challenge,
      ],
    );
    await run(bk.db, "UPDATE passes SET status = 'voided' WHERE id = ?", [f.badgePass.id]);
    const res = await bk.kit.post(f.device.headers, `/approvals/override/${o.challenge}`, {
      challenge: o.challenge,
      pin: '123456',
    });
    expect(res.status, await res.clone().text()).toBeGreaterThanOrEqual(400);
    expect(
      (
        await first<{ state: string }>(bk.db, 'SELECT state FROM scan_overrides WHERE id = ?', [
          o.challenge,
        ])
      )?.state,
    ).toBe('pin');
  });
});
