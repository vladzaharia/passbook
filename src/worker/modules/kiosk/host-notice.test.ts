import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { kioskHostEmail } from '../../email/kiosk-host.ts';
import { bump } from '../../platform/counters.ts';
import type { AppEnv } from '../../platform/env.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { shownGuestCode } from './guest-code-test-fixtures.ts';
import { ENQUEUE_MS, handleKioskHostNotice, notifyHost } from './host-notice.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { insertHost } from './repo-hosts.ts';

const HOUR = 3_600_000;
const HOST = 'sam.host@corp.test';
let kit: ScanKit;
let tpl: string;
let kiosk: Awaited<ReturnType<typeof pairKiosk>>;
/** Resolves every pending `clock.sleep`, as the wait running out. */
let timeUp: () => void;
let mail: { to: string; subject: string; text: string; html: string }[];

const walkIn = (emailHost: boolean) =>
  ({
    templateId: 'x',
    fields: [
      { key: 'firstName', required: true },
      { key: 'lastName', required: true },
    ],
    agreementIds: [],
    emailHost,
    handoff: 'qr',
  }) as never;

const guest = (extra: Record<string, unknown> = {}, mode: 'live' | 'test' = 'live') =>
  kit.scanPass(
    tpl,
    { plan: 'guest', firstName: 'Anna', lastName: 'Reed', tier: HOST, ...extra },
    { mode },
  );
const ids = (passId: string, hostId?: string) => ({
  orgId: kit.org.id,
  mode: 'live' as const,
  passId,
  scannerId: kiosk.id,
  ...(hostId ? { hostId } : {}),
});
const host = async (over: Partial<Parameters<typeof insertHost>[1]> = {}) => {
  const row = {
    id: `h-${Math.random().toString(36).slice(2, 10)}`,
    orgId: kit.org.id,
    mode: 'live' as const,
    displayName: 'Sam Host',
    email: HOST,
    notify: true,
    active: true,
    createdAt: 1,
    ...over,
  };
  await insertHost(kit.env.DB, row);
  return row.id;
};
const queued = (send: { mock: { calls: unknown[][] } }) =>
  send.mock.calls
    .map((c) => c[0] as Record<string, unknown>)
    .filter((j) => j.kind === 'kiosk.host_notice');

beforeEach(async () => {
  kit = await setupScanKit();
  // The test clock sleeps instantly, which would always lose the enqueue race: that wait is the test's to end.
  const sleepers: (() => void)[] = [];
  timeUp = () => {
    for (const done of sleepers.splice(0)) done();
  };
  vi.spyOn(kit.clock, 'sleep').mockImplementation((ms) =>
    ms === ENQUEUE_MS ? new Promise<void>((done) => void sleepers.push(done)) : Promise.resolve(),
  );
  mail = [];
  Object.assign(kit.env, {
    EMAIL: {
      send: async (m: (typeof mail)[number]) => {
        mail.push(m);
        return { messageId: 'm' };
      },
    } as unknown as AppEnv['EMAIL'],
  });
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo', hostEmail: 'tier' },
  });
  kiosk = await pairKiosk(kit, tpl, {
    entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    walkIn: walkIn(true),
  });
});

describe('guest code arrival', () => {
  it('queues ids only, reports hostNotified, and mails the host without guest contact', async () => {
    const send = vi.spyOn(kit.env.JOBS, 'send');
    const pass = await guest({ phone: '555-0100', company: 'Acme', email: 'anna@guest.test' });
    const choose = (await (
      await kit.post(kiosk.headers, '/kiosk/code', { code: await shownGuestCode(kit.env, pass) })
    ).json()) as { rows: { handle: string }[] };
    const res = await kit.post(kiosk.headers, '/kiosk/confirm', {
      handles: [choose.rows[0]?.handle],
    });
    expect(await res.json()).toMatchObject({ screen: 'welcome', hostNotified: true });
    const [job] = queued(send);
    expect(job).toBeDefined();
    expect(JSON.stringify(job)).not.toContain('@');
    await handleKioskHostNotice(job as never, kit.ctx);
    expect(mail).toHaveLength(1);
    expect(mail[0]?.to).toBe(HOST);
    expect(mail[0]?.subject).toMatch(/^Anna R\. has arrived at /);
    for (const secret of ['555-0100', 'Acme', 'anna@guest.test'])
      expect(`${mail[0]?.text}${mail[0]?.html}`).not.toContain(secret);
  });

  it('keeps the check-in when the queue is down', async () => {
    vi.spyOn(kit.env.JOBS, 'send').mockRejectedValue(new Error('queue down'));
    const pass = await guest();
    const choose = (await (
      await kit.post(kiosk.headers, '/kiosk/code', { code: await shownGuestCode(kit.env, pass) })
    ).json()) as { rows: { handle: string }[] };
    const res = await kit.post(kiosk.headers, '/kiosk/confirm', {
      handles: [choose.rows[0]?.handle],
    });
    expect(await res.json()).toMatchObject({ screen: 'welcome', hostNotified: false });
  });

  it('says nothing when the pass has no host address', async () => {
    const pass = await guest({ tier: '' });
    expect(await notifyHost(kit.ctx, ids(pass.id))).toBeNull();
  });
});

describe('test mode and developer orgs', () => {
  it('queues nothing and spends no cap for a test-mode arrival', async () => {
    const send = vi.spyOn(kit.env.JOBS, 'send');
    const testKiosk = await pairKiosk(kit, tpl, { walkIn: walkIn(true) }, { mode: 'test' });
    const pass = await guest({}, 'test');
    const tIds = { ...ids(pass.id), mode: 'test' as const, scannerId: testKiosk.id };
    expect(await notifyHost(kit.ctx, tIds)).toEqual({ notified: false });
    await handleKioskHostNotice({ kind: 'kiosk.host_notice', ...tIds, at: 1 }, kit.ctx);
    expect(queued(send)).toHaveLength(0);
    expect(mail).toHaveLength(0);
  });

  it('answers false and queues nothing for a developer org', async () => {
    const send = vi.spyOn(kit.env.JOBS, 'send');
    const dev = await makeOrg(kit.fx, { kind: 'developer' });
    const devTpl = await kit.scanTemplate(
      'Guest card',
      { actions: [CHECK_IN], access: ACCESS, roles: { guestCode: 'memberNo', hostEmail: 'tier' } },
      { orgId: dev.id, releaseModes: ['test'] },
    );
    const devKiosk = await kit.scanner({
      orgId: dev.id,
      mode: 'test',
      deviceRole: 'kiosk',
      templateIds: [devTpl],
      settings: { kiosk: { walkIn: walkIn(true) } },
    });
    const pass = await kit.scanPass(
      devTpl,
      { plan: 'guest', firstName: 'Anna', lastName: 'Reed', tier: HOST },
      { orgId: dev.id, mode: 'test' },
    );
    const dIds = { ...ids(pass.id), orgId: dev.id, scannerId: devKiosk.id };
    expect(await notifyHost(kit.ctx, { ...dIds, mode: 'test' })).toEqual({ notified: false });
    expect(await notifyHost(kit.ctx, dIds)).toEqual({ notified: false });
    await handleKioskHostNotice({ kind: 'kiosk.host_notice', ...dIds, at: 1 }, kit.ctx);
    expect(queued(send)).toHaveLength(0);
    expect(mail).toHaveLength(0);
  });
});

describe('caps', () => {
  it('allows one per pass per org-local day', async () => {
    const send = vi.spyOn(kit.env.JOBS, 'send');
    const pass = await guest();
    expect((await notifyHost(kit.ctx, ids(pass.id)))?.notified).toBe(true);
    expect((await notifyHost(kit.ctx, ids(pass.id)))?.notified).toBe(false);
    expect(queued(send)).toHaveLength(1);
    kit.clock.advance(24 * HOUR);
    expect((await notifyHost(kit.ctx, ids(pass.id)))?.notified).toBe(true);
  });

  it('allows 20 per host address an hour', async () => {
    const passes = await Promise.all(Array.from({ length: 21 }, () => guest()));
    const results = [];
    for (const p of passes) results.push((await notifyHost(kit.ctx, ids(p.id)))?.notified);
    expect(results.filter(Boolean)).toHaveLength(20);
    expect(results[20]).toBe(false);
    kit.clock.advance(HOUR);
    const next = await guest();
    expect((await notifyHost(kit.ctx, ids(next.id)))?.notified).toBe(true);
  });
});

describe('rechecked at send time', () => {
  const run = (sql: string, ...v: string[]) => kit.env.DB.prepare(sql).bind(...v);
  it.each([
    ['a revoked scanner', 'UPDATE scanners SET revoked_at = 1 WHERE id = ?', () => kiosk.id],
    ['a pass that is not active', "UPDATE passes SET status = 'voided' WHERE id = ?", 'pass'],
    ['a closed org', "UPDATE orgs SET status = 'deleted' WHERE id = ?", () => kit.org.id],
  ] as const)('mails nothing for %s', async (_n, sql, target) => {
    const pass = await guest();
    await run(sql, typeof target === 'function' ? target() : pass.id).run();
    await handleKioskHostNotice(
      { kind: 'kiosk.host_notice', ...ids(pass.id), at: kit.clock.now() },
      kit.ctx,
    );
    expect(mail).toHaveLength(0);
  });
});

describe('a slow queue', () => {
  it('answers not notified once the wait runs out', async () => {
    vi.spyOn(kit.env.JOBS, 'send').mockReturnValue(new Promise(() => undefined));
    const pass = await guest();
    const answer = notifyHost(kit.ctx, ids(pass.id));
    await vi.waitFor(() => expect(kit.clock.sleep).toHaveBeenCalledWith(ENQUEUE_MS));
    timeUp();
    expect(await answer).toEqual({ notified: false });
  });

  it('logs an enqueue that fails after the wait ran out', async () => {
    let fail: (error: Error) => void = () => undefined;
    vi.spyOn(kit.env.JOBS, 'send').mockReturnValue(
      new Promise<QueueSendResponse>((_, reject) => {
        fail = reject;
      }),
    );
    const error = vi.spyOn(kit.ctx.log, 'error');
    const pass = await guest();
    const answer = notifyHost(kit.ctx, ids(pass.id));
    await vi.waitFor(() => expect(kit.clock.sleep).toHaveBeenCalledWith(ENQUEUE_MS));
    timeUp();
    expect(await answer).toEqual({ notified: false });
    fail(new Error('queue down'));
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        'kiosk.host_notice.enqueue_failed',
        expect.objectContaining({ code: 'KIOSK_HOST_NOTICE_ENQUEUE' }),
      ),
    );
  });

  it('answers notified when the queue is quicker than the wait', async () => {
    const pass = await guest();
    expect(await notifyHost(kit.ctx, ids(pass.id))).toEqual({ notified: true });
  });
});

describe('once only', () => {
  it('mails a retried job once, and again after a failed send', async () => {
    const pass = await guest();
    const job = { kind: 'kiosk.host_notice' as const, ...ids(pass.id), at: kit.clock.now() };
    await handleKioskHostNotice(job, kit.ctx);
    await handleKioskHostNotice(job, kit.ctx);
    expect(mail).toHaveLength(1);
    const other = await guest();
    const again = { ...job, ...ids(other.id) };
    const send = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({});
    Object.assign(kit.env, { EMAIL: { send } });
    await expect(handleKioskHostNotice(again, kit.ctx)).rejects.toThrow('down');
    await handleKioskHostNotice(again, kit.ctx);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('day window', () => {
  it('follows the org zone, not the scanner zone', async () => {
    await kit.env.DB.prepare('UPDATE scanners SET time_zone = ? WHERE id = ?')
      .bind('Pacific/Kiritimati', kiosk.id)
      .run();
    const pass = await guest();
    const at = (h: number, d = 2) => kit.clock.set(Date.UTC(2026, 11, d, h));
    at(9);
    expect((await notifyHost(kit.ctx, ids(pass.id)))?.notified).toBe(true);
    // Los Angeles is still 2 December; Kiritimati (UTC+14) is already 3 December.
    at(11);
    expect((await notifyHost(kit.ctx, ids(pass.id)))?.notified).toBe(false);
    at(8, 3);
    expect((await notifyHost(kit.ctx, ids(pass.id)))?.notified).toBe(true);
  });
});

describe('org ceiling', () => {
  it('refuses past 200 an hour across addresses, and resumes next hour', async () => {
    const now = kit.clock.now();
    await bump(kit.env.DB, `kiosk:hostnotice:org:h:${kit.org.id}`, now - (now % HOUR), 200);
    const p = await guest({ tier: 'h201@corp.test' });
    expect((await notifyHost(kit.ctx, ids(p.id)))?.notified).toBe(false);
    kit.clock.advance(HOUR);
    const next = await guest({ tier: 'late@corp.test' });
    expect((await notifyHost(kit.ctx, ids(next.id)))?.notified).toBe(true);
  });
});

describe('a chosen host', () => {
  it('is mailed with the display first name', async () => {
    const pass = await guest({ tier: '' });
    const out = await notifyHost(kit.ctx, ids(pass.id, await host()));
    expect(out).toEqual({ notified: true, hostName: 'Sam' });
  });

  it.each([
    ['notify off', { notify: false }],
    ['inactive', { active: false }],
  ])('is not mailed when %s', async (_n, over) => {
    const pass = await guest({ tier: '' });
    expect(await notifyHost(kit.ctx, ids(pass.id, await host(over)))).toBeNull();
  });

  it('is not mailed from another org', async () => {
    const other = await makeOrg(kit.fx);
    const pass = await guest({ tier: '' });
    expect(await notifyHost(kit.ctx, ids(pass.id, await host({ orgId: other.id })))).toBeNull();
  });

  it('is not mailed when the kiosk has emailHost off', async () => {
    const off = await pairKiosk(kit, tpl, { walkIn: walkIn(false) });
    const pass = await guest({ tier: '' });
    expect(
      await notifyHost(kit.ctx, { ...ids(pass.id, await host()), scannerId: off.id }),
    ).toBeNull();
  });
});

describe('the guest name in the mail', () => {
  it('is cut to 24 characters', async () => {
    const pass = await guest({ firstName: `${'A'.repeat(40)}   B`, lastName: 'Reed' });
    await handleKioskHostNotice(
      { kind: 'kiosk.host_notice', ...ids(pass.id), at: kit.clock.now() },
      kit.ctx,
    );
    expect(mail[0]?.subject).toMatch(/^A{24} R\. has arrived/);
  });
});

describe('the mail', () => {
  const a = {
    guest: 'Anna R.',
    place: 'Front desk',
    at: Date.UTC(2026, 11, 2, 22, 5),
    zone: 'America/Los_Angeles',
  };
  it('shows the org zone clock in 12 or 24 h', () => {
    expect(kioskHostEmail('', 'Org', { ...a, clock24: false }).text).toContain('2:05 PM');
    expect(kioskHostEmail('', 'Org', { ...a, clock24: true }).text).toContain('14:05');
  });
});
