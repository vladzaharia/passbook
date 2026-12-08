// A customer screen's GET /scan/session reads the org default and the session layer inside the
// batch the route already makes: no round trip beyond a plain scanner's.
import { describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import * as layers from './customer-settings-layers.ts';
import { kit } from './scan-hub-test-fixtures.ts';
import { tripsFrom } from './trips-test-support.ts';

const AUTHORIZED = /AS authorized/;

async function setOrg() {
  await run(
    kit.env.DB,
    'INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)',
    [`org:${kit.org.id}`, 'screen.customer.preset', JSON.stringify('split')],
  );
  clearSettingsCache(kit.env.DB);
}

async function warmTrips(headers: Record<string, string>, cold: boolean) {
  expect((await kit.get(headers, '/session')).status).toBe(200);
  if (cold) clearSettingsCache(kit.env.DB);
  const { trips } = await tripsFrom(kit.env, AUTHORIZED, async () => {
    expect((await kit.get(headers, '/session')).status).toBe(200);
  });
  return trips;
}

describe('GET /scan/session round trips for a customer screen', () => {
  it('a customer screen with a cold org cache takes no more trips than a warm one', async () => {
    await setOrg();
    const customer = await kit.scanner({ deviceRole: 'customer', kind: 'display' });
    const cold = await warmTrips(customer.headers, true);
    expect(cold).toBeLessThanOrEqual(await warmTrips(customer.headers, false));
  });

  it('a Duo (operator-customer) screen with a cold org cache takes the plain scanner trips', async () => {
    await setOrg();
    const plain = await kit.scanner({ deviceRole: 'scan' });
    const duo = await kit.scanner({
      deviceRole: 'scan',
      settings: { display: { arrangement: 'operator-customer' } },
    });
    expect(await warmTrips(duo.headers, true)).toBe(await warmTrips(plain.headers, true));
  });
});

describe('GET /scan/session when the defaults cannot be read', () => {
  it('still answers with the screen own settings and logs the code', async () => {
    const device = await kit.scanner({
      deviceRole: 'customer',
      kind: 'display',
      settings: { display: { customer: { buddy: true } } },
    });
    const spy = vi.spyOn(layers, 'orgLayer').mockRejectedValue(new Error('read failed'));
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      const response = await kit.get(device.headers, '/session');
      expect(response.status).toBe(200);
      const body = (await response.json()) as { scanner?: { settings?: Record<string, any> } };
      expect(body.scanner?.settings?.display?.customer).toMatchObject({ buddy: true });
      expect(lines.join('\n')).toContain('SCAN_CUSTOMER_SESSION_SETTINGS_FAILED');
    } finally {
      spy.mockRestore();
      error.mockRestore();
    }
  });
});
