import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { first, run } from '../../platform/db.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, setPlan } = t;
beforeAll(() => t.setup('Fence'));

async function paired(name: string, type?: 'operator' | 'kiosk') {
  const made = await fx.device(t.sessionId, name);
  const headers = await fx.pair(made.pairing?.code ?? '');
  if (type) expect((await switchTo(made.id, type)).status).toBe(200);
  const call = (method: string, path: string, scanType?: string, body?: unknown) =>
    fx.call(method, path, body, { ...headers, ...(scanType ? { 'x-scan-type': scanType } : {}) });
  return { id: made.id, call };
}

describe('the type fence', () => {
  it('refuses the old header on a warm cache and on a cold one, and passes a missing header', async () => {
    const warm = await paired('warm');
    const cold = await paired('cold');
    expect((await warm.call('GET', '/scan/session', 'scanner')).status).toBe(200);
    expect((await warm.call('GET', '/scan/session', 'scanner')).status).toBe(200);
    expect((await switchTo(warm.id, 'customer')).status).toBe(200);
    expect((await switchTo(cold.id, 'customer')).status).toBe(200);
    for (const d of [warm, cold]) {
      await expectProblem(
        await d.call('GET', '/scan/session', 'scanner'),
        409,
        'DEVICE_TYPE_CHANGED',
      );
      expect((await d.call('GET', '/scan/session', 'customer')).status).toBe(200);
      expect((await d.call('GET', '/scan/session')).status).toBe(200);
    }
  });

  it('refuses act and resolve, and a header of no type', async () => {
    const d = await paired('acts');
    expect((await switchTo(d.id, 'operator')).status).toBe(200);
    for (const path of ['/scan/actions', '/scan/resolve'])
      await expectProblem(await d.call('POST', path, 'scanner', {}), 409, 'DEVICE_TYPE_CHANGED');
    await expectProblem(await d.call('GET', '/scan/session', 'bogus'), 409, 'DEVICE_TYPE_CHANGED');
  });

  it('tells an Operator from a Scanner by the layout', async () => {
    const d = await paired('layout', 'operator');
    expect((await d.call('GET', '/scan/session', 'operator')).status).toBe(200);
    await expectProblem(
      await d.call('GET', '/scan/session', 'scanner'),
      409,
      'DEVICE_TYPE_CHANGED',
    );
  });

  it('never fences POST /scan/device or the type read', async () => {
    const d = await paired('exempt');
    expect((await switchTo(d.id, 'customer')).status).toBe(200);
    expect((await d.call('GET', '/scan/device/type', 'scanner')).status).toBe(200);
    const report = await d.call('POST', '/scan/device', 'scanner', { capabilities: {} });
    expect(report.status).not.toBe(409);
  });
});

describe('GET /scan/device/type', () => {
  it('answers the stored type and epoch for every type', async () => {
    const d = await paired('read');
    const read = async () =>
      (await (await d.call('GET', '/scan/device/type')).json()) as {
        type: string;
        configEpoch: number;
        suspended: boolean;
      };
    const first = await read();
    expect(first).toMatchObject({ type: 'scanner', suspended: false });
    for (const type of ['operator', 'customer', 'monitor', 'kiosk'] as const) {
      expect((await switchTo(d.id, type)).status).toBe(200);
      const next = await read();
      expect(next.type).toBe(type);
      expect(next.configEpoch).toBeGreaterThan(first.configEpoch);
    }
  });

  it('hands a reloaded Kiosk the csrf secret its pair response gave it, and no one else', async () => {
    const d = await paired('csrf', 'kiosk');
    const read = (await (await d.call('GET', '/scan/device/type')).json()) as {
      csrfToken?: string | null;
    };
    expect(read.csrfToken).toMatch(/\S{16,}/);
    const keyed = await fx.call('GET', '/scan/device/type', undefined, {
      ...fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scans:write'] }),
    });
    expect(JSON.stringify(await keyed.json())).not.toContain('csrfToken":"');
  });

  it('hands a reloaded Kiosk the brand a fresh pair shows, and no other type', async () => {
    await run(fx.kit.env.DB, 'UPDATE orgs SET branding = ? WHERE id = ?', [
      JSON.stringify({ accent: '#112233' }),
      fx.kit.org.id,
    ]);
    const org = await first<{ name: string }>(fx.kit.env.DB, 'SELECT name FROM orgs WHERE id = ?', [
      fx.kit.org.id,
    ]);
    const kiosk = await paired('brand', 'kiosk');
    const read = (await (await kiosk.call('GET', '/scan/device/type')).json()) as {
      brand?: { name: string; accent: string | null; logo: unknown };
    };
    expect(read.brand).toEqual({ name: org?.name, accent: '#112233', logo: null });
    const door = await paired('brand-door');
    expect(
      Object.hasOwn(
        (await (await door.call('GET', '/scan/device/type')).json()) as object,
        'brand',
      ),
    ).toBe(false);
  });

  it('answers a paused Kiosk, and a lapsed one with suspended and the stored type', async () => {
    const d = await paired('lapsed', 'kiosk');
    await run(fx.kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      fx.kit.clock.now(),
      d.id,
    ]);
    await setPlan('starter');
    const res = await d.call('GET', '/scan/device/type');
    await setPlan('business');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ type: 'kiosk', suspended: true });
  });

  it('refuses an admin session, an API key and a missing credential', async () => {
    await expectProblem(await fx.call('GET', '/scan/device/type'), 422, 'SCAN_SCOPE_REQUIRED');
    const keyed = await fx.call('GET', '/scan/device/type', undefined, {
      ...fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scans:write'] }),
    });
    await expectProblem(keyed, 403, 'API_KEY_ROUTE');
    const res = await fx.call('GET', '/scan/device/type', undefined, {});
    expect(res.status).toBe(401);
  });

  it('refuses a scoped admin and a managed admin actor with 403', async () => {
    const d = await paired('scoped-admin');
    const scope = `orgId=${fx.kit.org.id}&timeZone=UTC`;
    await expectProblem(await fx.call('GET', `/scan/device/type?${scope}`), 403, 'FORBIDDEN');
    await expectProblem(
      await fx.call('GET', `/scan/device/type?${scope}&setupId=${d.id}`),
      403,
      'SCAN_ADMIN_SETUP_REQUIRED',
    );
  });

  it('does not count as a contact: the floor for queued reads stays put', async () => {
    const d = await paired('no-contact');
    const contactAt = () =>
      first<{ contact_at: number | null }>(
        fx.kit.env.DB,
        'SELECT contact_at FROM scanners WHERE id = ?',
        [d.id],
      ).then((r) => r?.contact_at ?? null);
    const before = await contactAt();
    fx.kit.clock.advance(60_000);
    expect((await d.call('GET', '/scan/device/type')).status).toBe(200);
    expect(await contactAt()).toBe(before);
  });

  it.each(['unpaired', 'removed'] as const)('401 with reason %s once revoked', async (reason) => {
    const d = await paired(`gone-${reason}`);
    await run(
      fx.kit.env.DB,
      'UPDATE scanners SET revoked_at = ?, revoked_reason = ? WHERE id = ?',
      [fx.kit.clock.now(), reason === 'unpaired' ? 'unpaired' : null, d.id],
    );
    const res = await d.call('GET', '/scan/device/type');
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ reason });
  });
});
