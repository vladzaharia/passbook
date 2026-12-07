import { beforeAll, describe, expect, it } from 'vitest';
import { ScreenInfoSchema } from '../../../shared/contracts/scan-screen.ts';
import { run } from '../../platform/db.ts';
import { kioskBody } from './device-type-switch-test-fixtures.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

async function sessionOf(surface: 'phone' | 'customer' | 'desk' | 'kiosk') {
  const { parent, device, pair, call, kit } = fixture;
  const session = await parent(`Screen info ${surface}`);
  const made = await device(
    session.id,
    `Screen info ${surface} device`,
    surface === 'kiosk' ? 'customer' : surface,
  );
  if (surface === 'kiosk') {
    await run(kit.env.DB, "UPDATE scanners SET device_role='kiosk', settings=? WHERE id=?", [
      JSON.stringify({ kiosk: kioskBody }),
      made.id,
    ]);
  }
  const headers = await pair(made.pairing?.code ?? '');
  const read = async () =>
    (await (await call('GET', '/scan/session', undefined, headers)).json()) as {
      screenInfo?: unknown;
    };
  return read;
}

describe('ScanSession.screenInfo', () => {
  it('is on a customer screen, valid and stable across reads', async () => {
    const read = await sessionOf('customer');
    const first = (await read()).screenInfo;
    const info = ScreenInfoSchema.parse(first);
    expect(info.rev).toMatch(/^[0-9a-f]{16}$/);
    expect(info.ways).toEqual([]);
    expect(JSON.stringify(info)).not.toMatch(/tpl-|template/i);
    expect((await read()).screenInfo).toEqual(first);
  });

  it('is absent on a staff scanner', async () => {
    const read = await sessionOf('phone');
    expect(await read()).not.toHaveProperty('screenInfo');
  });

  it('is absent on a kiosk', async () => {
    const read = await sessionOf('kiosk');
    expect(await read()).not.toHaveProperty('screenInfo');
  });
});
