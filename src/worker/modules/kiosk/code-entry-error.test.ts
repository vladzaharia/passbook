import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

const boom = vi.hoisted(() => ({ on: false }));
vi.mock('./repo-lookup.ts', async (original) => {
  const real = await original<typeof import('./repo-lookup.ts')>();
  return {
    ...real,
    passRowsByIds: (...args: Parameters<typeof real.passRowsByIds>) => {
      if (boom.on) throw new TypeError('unexpected');
      return real.passRowsByIds(...args);
    },
  };
});

let kit: ScanKit;

beforeEach(async () => {
  boom.on = false;
  kit = await setupScanKit();
});

describe('code entry candidate failure', () => {
  it('logs an unexpected throw as error and still answers see_desk', async () => {
    const tpl = await kit.scanTemplate('Guest card', {
      actions: [CHECK_IN],
      access: ACCESS,
      roles: { guestCode: 'memberNo' },
    });
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const device = await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    boom.on = true;
    const res = await kit.post(device.headers, '/kiosk/code', {
      code: await guestCodeOf(kit.env, pass),
    });
    expect(await res.json()).toEqual({ screen: 'see_desk' });
    const lines = error.mock.calls.map(([l]) => String(l));
    expect(
      lines.some(
        (l) =>
          l.includes('kiosk.code.candidate_failed') &&
          l.includes('"level":"error"') &&
          l.includes('KIOSK_CANDIDATE_ERROR'),
      ),
    ).toBe(true);
    error.mockRestore();
  });
});
