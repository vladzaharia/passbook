import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeScanner, makeScanStaff } from '../../../../test/helpers/index.ts';
import { DEFAULT_SETTINGS } from '../scan/dto-console.ts';
import { workspace } from '../scan/repo-session-activity-authority-test-fixtures.ts';
import { programTag } from './ntag424/sim/program.ts';
import { startProgram } from './program.ts';
import { authProgram } from './program-auth.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./program-relay.ts', async (orig) => {
  const m = await orig<typeof import('./program-relay.ts')>();
  return { ...m, scannerProgramAuthority: vi.fn(m.scannerProgramAuthority) };
});

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});

describe('a Manager on the phone app', () => {
  it('is granted the relay with the staff member; first keying still refuses it', async () => {
    const d = await h.device({ report: 'ios' });
    const before = await h.programCount();
    const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin'));
    expect(await h.granted()).toMatchObject({
      actor: { type: 'scanner', id: d.scanner.id, staffId: d.staff?.id },
      relay: { platform: 'device', transport: 'builtin' },
      manager: true,
    });
    await h.refuses(r, 'blank');
    expect(await h.programCount()).toBe(before);
  });

  it('may not continue a hold that began with first keying', async () => {
    const id = await h.started();
    const d = await h.device();
    const step = { responses: ['00'.repeat(16)] };
    await h.refuses(
      await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/auth`, step),
      'blank',
    );
    await h.refuses(
      await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/abort`, {
        responses: [],
        why: 'cancelled',
      }),
      'blank',
    );
  });

  it('may not continue it with the device relay off or unset either', async () => {
    const id = await h.started();
    const d = await h.device();
    const env = h.f.kit.env as { DEVICE_PROGRAM_RELAY_ENABLED?: string };
    try {
      for (const flag of ['0', undefined]) {
        if (flag === undefined) delete env.DEVICE_PROGRAM_RELAY_ENABLED;
        else env.DEVICE_PROGRAM_RELAY_ENABLED = flag;
        const step = { responses: ['00'.repeat(16)] };
        await h.refuses(
          await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/auth`, step),
          'blank',
        );
      }
    } finally {
      env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
    }
  });
});

describe('the service itself', () => {
  it('refuses a device relay first keying, starting or continuing, with no route in front', async () => {
    const a = {
      ...(await h.f.authority({ scannerId: 'svc-scanner' })),
      relay: { platform: 'device' as const, transport: 'usb' },
    };
    const before = await h.programCount();
    await expect(startProgram(h.f.kit.ctx, a, await h.hello(h.sim(), 'usb'))).rejects.toMatchObject(
      {
        code: 'TAG_PROGRAM_RELAY',
      },
    );
    expect(await h.programCount()).toBe(before);
    const id = await h.started();
    await expect(
      authProgram(h.f.kit.ctx, a, id, { responses: ['00'.repeat(16)] }),
    ).rejects.toMatchObject({ code: 'TAG_PROGRAM_RELAY' });
  });
});

describe('the relay is refused', () => {
  it('for first keying whatever the report: the report is not read', async () => {
    for (const report of ['ios', 'android', 'browser', null] as const) {
      const d = await h.device({ report });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')), 'blank');
      expect(await h.granted()).toMatchObject({ relay: { platform: 'device' } });
    }
  });

  it('for first keying over any transport, or none', async () => {
    const d = await h.device();
    for (const transport of ['web-bluetooth', 'keyboard', 'bluetooth', 'usb', 'builtin', undefined])
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), transport)), 'blank');
  });

  it('for a staff member who is not a Manager, and for a device with nobody signed in', async () => {
    for (const staff of ['desk', null] as const) {
      const d = await h.device({ staff });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')), 'staff');
    }
  });

  it('on a kiosk: the kiosk gate answers first, so the relay logs nothing', async () => {
    const d = await h.device({ role: 'kiosk', staff: null });
    const seen = h.reasons().length;
    const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin'));
    expect(r.status).toBe(403);
    expect((await h.problem(r)).code).toBe('KIOSK_NOT_ALLOWED');
    expect(h.reasons()).toHaveLength(seen);
  });

  it('on a monitor and a customer screen', async () => {
    for (const role of ['monitor', 'customer'] as const) {
      const d = await h.device({ role, staff: null });
      await h.refuses(
        await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')),
        'device',
      );
    }
  });

  it('before any program row, and logs the code once with nothing of the tag', async () => {
    const seen = h.reasons().length;
    const before = await h.programCount();
    const d = await h.device({ report: 'browser' });
    const body = await h.hello(h.sim(), 'builtin');
    await h.refuses(await h.start(d.scanner.headers, body), 'blank');
    expect(await h.programCount()).toBe(before);
    expect(h.reasons()).toHaveLength(seen + 1);
    const line = h.refusalLines().at(-1) ?? '';
    expect(line).toContain('TAG_PROGRAM_RELAY');
    for (const secret of [body.uid, body.sig, body.auth1, body.version])
      expect(line).not.toContain(secret);
  });
});

describe('an nfc:keys key of the org', () => {
  it('drives the org reader; the audit says api', async () => {
    const k = await h.key();
    const r = await h.call(k.headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await h.programAudit();
    expect(row).toMatchObject({ actor_type: 'api_key' });
    expect(await h.relayOf()).toEqual({ platform: 'api', transport: 'usb' });
  });

  it('works with the device relay off', async () => {
    h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '0';
    try {
      const r = await h.call(
        (await h.key()).headers,
        '/tag-programs',
        await h.hello(h.sim(), 'usb'),
      );
      expect(r.status, await r.clone().text()).toBe(200);
    } finally {
      h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
    }
  });

  it('is refused over a transport that may not program', async () => {
    await h.refuses(
      await h.call((await h.key()).headers, '/tag-programs', await h.hello(h.sim())),
      'transport',
    );
  });

  it('is refused without the scope', async () => {
    const k = await h.key(['nfc:read']);
    expect((await h.call(k.headers, '/tag-programs', await h.hello(h.sim(), 'usb'))).status).toBe(
      403,
    );
  });

  it("is refused alike in test mode, and finds nothing of another org's program", async () => {
    const id = await h.started();
    const other = await h.f.org();
    const foreign = await makeApiKey(h.f.kit.fx, {
      orgId: other.org.id,
      scopes: ['nfc:keys'],
      mode: 'live',
      expiresAt: h.f.kit.clock.now() + 86_400_000,
    });
    const step = { responses: ['00'.repeat(16)] };
    expect((await h.call(foreign.headers, `/tag-programs/${id}/auth`, step)).status).toBe(404);
    const test = await h.key(['nfc:keys'], { mode: 'test' });
    await h.refuses(
      await h.call(test.headers, '/tag-programs', await h.hello(h.sim(), 'usb')),
      'key',
    );
  });

  it("finds nothing of another org's device, even one with a native report", async () => {
    const id = await h.started();
    const other = await h.f.org();
    const staff = await makeScanStaff(h.f.kit.fx, { orgId: other.org.id, role: 'manager' });
    const foreign = await makeScanner(h.f.kit.fx, {
      orgId: other.org.id,
      staffId: staff.id,
      settings: { staffSignIn: true },
    });
    await workspace(h.f.kit, foreign, null, { ...DEFAULT_SETTINGS, staffSignIn: true });
    await h.report(foreign.id, 'android');
    const r = await h.f.kit.post(foreign.headers, `/tag-programs/${id}/abort`, {
      responses: [],
      why: 'cancelled',
    });
    expect(r.status, await r.clone().text()).toBe(404);
    expect((await h.problem(r)).code).toBe('TAG_NOT_FOUND');
  });
});

describe('a tag started elsewhere', () => {
  it('another scanner is told to finish on the original one', async () => {
    const tag = h.sim();
    const a = await h.f.authority({ scannerId: 'orig-a' });
    tag.tearAt(12, 'after');
    await expect(programTag(h.f.sendOf(tag), h.f.port(a))).rejects.toMatchObject({
      name: 'TagLostError',
    });
    tag.reattach();
    h.f.kit.clock.advance(61_000);
    const other = await h.f.authority({ scannerId: 'orig-b' });
    await expect(programTag(h.f.sendOf(tag), h.f.port(other))).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
      message: 'Finish on the original scanner.',
    });
  });
});
