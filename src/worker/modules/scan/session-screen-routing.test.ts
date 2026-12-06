import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo } = t;
beforeAll(() => t.setup('Routing'));

const routes = [{ when: { zones: ['z1'] }, route: 'left', lane: '2' }];
const verdict = { style: 'v2', routes, deskRoute: 'back' };

async function sessionOf(type: 'scanner' | 'customer') {
  const made = await fx.device(t.sessionId, `routing-${type}`);
  const headers = await fx.pair(made.pairing?.code ?? '');
  if (type !== 'scanner') expect((await switchTo(made.id, type)).status).toBe(200);
  await run(fx.kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
    JSON.stringify({ display: { customer: { preset: 'strip', verdict } } }),
    made.id,
  ]);
  const res = await fx.call('GET', '/scan/session', undefined, {
    ...headers,
    'x-scan-type': type,
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    device: { settings: { display?: { customer?: { verdict?: Record<string, unknown> } } } };
  };
  return body.device.settings.display?.customer?.verdict;
}

describe('routing settings on a session', () => {
  it('reach a staff device', async () => {
    expect((await sessionOf('scanner'))?.routes).toEqual(routes);
  });
  it('are left out for a screen device, with the fixed routes kept', async () => {
    const seen = await sessionOf('customer');
    expect(seen).not.toHaveProperty('routes');
    expect(seen).toMatchObject({ style: 'v2', deskRoute: 'back' });
  });
});
