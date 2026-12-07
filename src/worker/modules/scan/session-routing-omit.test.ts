import { beforeAll, describe, expect, it } from 'vitest';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const ROUTES = [{ when: { templates: ['tpl-1'] }, route: 'left', lane: 'Lane 1' }];

async function settingsOf(surface: 'phone' | 'customer') {
  const { parent, device, pair, call } = fixture;
  const session = await parent(`Routing ${surface}`);
  const made = await device(session.id, `Routing ${surface} device`, surface);
  const customer = { preset: 'frame', verdict: { style: 'v2', routes: ROUTES } };
  const saved = await call('PATCH', `/scanning-sessions/${session.id}/devices/${made.id}`, {
    overrides: { display: { customer } },
  });
  expect(saved.status).toBe(200);
  const headers = await pair(made.pairing?.code ?? '');
  const body = (await (await call('GET', '/scan/session', undefined, headers)).json()) as {
    scanner: { settings: { display?: { customer?: { verdict?: { style?: string } } } } };
  };
  return body.scanner.settings.display?.customer?.verdict;
}

describe('session read, routing settings', () => {
  it('omits routes for a screen device and keeps the rest', async () => {
    const verdict = await settingsOf('customer');
    expect(verdict).toEqual({ style: 'v2' });
  });

  it('keeps routes for a staff scanner', async () => {
    const verdict = await settingsOf('phone');
    expect(verdict).toEqual({ style: 'v2', routes: ROUTES });
  });
});
