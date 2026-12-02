import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { KioskStatusSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { all, first, run } from '../../platform/db.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { windowStarts } from '../scan/repo-pin-only.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { KIOSK_PIN_HOURLY_CAP } from '../scan/staff-pin-only.ts';
import { KIOSK_PRESETS } from './presets.ts';

const fx = scanningSessionsFixture();
beforeAll(async () => {
  await fx.setup();
  await run(fx.kit.env.DB, "UPDATE org_entitlements SET preset = 'business' WHERE org_id = ?", [
    fx.kit.org.id,
  ]);
});

const preset = KIOSK_PRESETS[0];
const made = async (headers = fx.fake.admin()) => {
  const s = await fx.call(
    'POST',
    '/scanning-sessions',
    { orgId: fx.kit.org.id, name: `S${crypto.randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    headers,
  );
  const session = (await s.json()) as { id: string };
  const res = await fx.call(
    'POST',
    `/scanning-sessions/${session.id}/devices`,
    {
      deviceRole: 'kiosk',
      name: `Door ${crypto.randomUUID().slice(0, 6)}`,
      kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id },
    },
    headers,
  );
  expect(res.status, await res.clone().text()).toBe(201);
  const kiosk = (await res.json()) as { id: string; pairing: { code: string } };
  return { sid: session.id, id: kiosk.id, code: kiosk.pairing.code };
};
const url = (k: { sid: string; id: string }, tail: string) =>
  `/scanning-sessions/${k.sid}/devices/${k.id}/${tail}`;
const seed = (key: string, window: number, count: number) =>
  run(
    fx.kit.env.DB,
    'INSERT INTO counters (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT (key, window_start) DO UPDATE SET count = excluded.count',
    [key, window, count],
  );
const starts = async () =>
  windowStarts(fx.kit.clock.now(), await readOrgTimeZone(fx.kit.env.DB, fx.kit.org.id));
const status = async (k: { sid: string; id: string }, headers = fx.fake.admin()) => {
  const res = await fx.call('GET', url(k, 'kiosk-status'), undefined, headers);
  expect(res.status, await res.clone().text()).toBe(200);
  return KioskStatusSchema.parse(await res.json());
};

describe('clear a kiosk PIN lock', () => {
  it('flips pinLocked, clears the kiosk counters, audits, and leaves the org counter', async () => {
    const k = await made();
    const now = await starts();
    expect((await status(k)).pinLocked).toBe(false);
    await seed(`scan:pinonly:h:kiosk:${k.id}`, now.hour, KIOSK_PIN_HOURLY_CAP);
    await seed(`scan:pinonly:d:kiosks:${fx.kit.org.id}`, now.day, 2);
    expect((await status(k)).pinLocked).toBe(true);
    const res = await fx.call('POST', url(k, 'clear-pin-lock'), {});
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ scannerId: k.id, pinLocked: false });
    expect((await status(k)).pinLocked).toBe(false);
    const left = await all<{ key: string; count: number }>(
      fx.kit.env.DB,
      "SELECT key, count FROM counters WHERE key LIKE '%kiosk%'",
    );
    expect(left.map((r) => r.key)).toEqual([`scan:pinonly:d:kiosks:${fx.kit.org.id}`]);
    expect(left[0]?.count).toBe(2);
    const audits = await all<{ detail: string }>(
      fx.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan.kiosk.pin_lock_clear' AND target_id = ?",
      [k.id],
    );
    expect(audits).toHaveLength(1);
  });

  it('is refused for a kiosk of another org, a Staff device and a read key', async () => {
    const k = await made();
    const staff = await fx.device(k.sid, `Staff ${crypto.randomUUID().slice(0, 4)}`);
    await expectProblem(
      await fx.call('POST', url({ sid: k.sid, id: staff.id }, 'clear-pin-lock'), {}),
      404,
      'KIOSK_NOT_FOUND',
    );
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const other = await makeOrg(fx.kit.fx);
    const foreign = fx.fake.apiKey({ orgId: other.id, scopes: ['scanning:write'] });
    await expectProblem(
      await fx.call('POST', url(k, 'clear-pin-lock'), {}, foreign),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
    const read = fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scan-setup:read'] });
    const denied = await fx.call('POST', url(k, 'clear-pin-lock'), {}, read);
    expect([401, 403]).toContain(denied.status);
    const member = fx.fake.session({ userId: 'viewer-1', roles: ['user'] });
    const noRole = await fx.call('POST', url(k, 'clear-pin-lock'), {}, member);
    expect([403, 404]).toContain(noRole.status);
    expect(
      await first(
        fx.kit.env.DB,
        "SELECT 1 AS x FROM audit_log WHERE action = 'scan.kiosk.pin_lock_clear' AND target_id = ?",
        [k.id],
      ),
    ).toBeNull();
  });

  it('does not touch another kiosk of the same org', async () => {
    const a = await made();
    const b = await made();
    const now = await starts();
    await seed(`scan:pinonly:h:kiosk:${a.id}`, now.hour, KIOSK_PIN_HOURLY_CAP);
    await seed(`scan:pinonly:h:kiosk:${b.id}`, now.hour, KIOSK_PIN_HOURLY_CAP);
    await fx.call('POST', url(a, 'clear-pin-lock'), {});
    expect((await status(a)).pinLocked).toBe(false);
    expect((await status(b)).pinLocked).toBe(true);
  });

  it('accepts the next correct PIN on a cleared kiosk, after refusing it while locked', async () => {
    const k = await made();
    const staff = await fx.kit.staff('desk');
    await run(
      fx.kit.env.DB,
      "UPDATE scanning_sessions SET settings = json_set(settings, '$.staffSignIn', json('true')) WHERE id = ?",
      [k.sid],
    );
    const headers = await fx.pair(k.code);
    const signIn = () => fx.call('POST', '/scan/staff', { pin: staff.pin }, headers);
    const now = await starts();
    await seed(`scan:pinonly:h:kiosk:${k.id}`, now.hour, KIOSK_PIN_HOURLY_CAP);
    await expectProblem(await signIn(), 429, 'KIOSK_PIN_LOCKED');
    const res = await fx.call('POST', url(k, 'clear-pin-lock'), {});
    expect(res.status, await res.clone().text()).toBe(200);
    const ok = await signIn();
    expect(ok.status, await ok.clone().text()).toBe(200);
  });
});
