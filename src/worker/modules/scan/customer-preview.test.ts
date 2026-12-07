import { beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
beforeEach(async () => {
  kit = await setupScanKit();
});

const sample = (state: string, extra: object = {}) => ({
  scope: { orgId: kit.org.id, timeZone: 'UTC' },
  settings: {},
  sample: { state, ...extra },
});
const path = (id: string) => `/devices/${id}/customer-display/preview`;
const rowOf = (id: string) =>
  first<Record<string, unknown>>(kit.env.DB, 'SELECT * FROM scanners WHERE id = ?', [id]);

describe('POST /scan/devices/{id}/customer-display/preview', () => {
  it('renders the view an admin asked for, and writes nothing', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const before = await rowOf(screen.id);
    const res = await kit.post(
      kit.admin(),
      path(screen.id),
      {
        scope: { orgId: kit.org.id, timeZone: 'UTC' },
        settings: { verdict: { slots: { in: { word: 'Welcome in', icon: 'check' } } } },
        sample: { state: 'in', until: 'Dec 31' },
      },
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as { view: Record<string, any>; marks: string[] };
    expect(body.view).toMatchObject({
      screen: 'ok',
      direction: 'in',
      band: { headline: 'Welcome in' },
      until: 'Dec 31',
    });
    expect(body.marks).toEqual([]);
    expect(await rowOf(screen.id)).toEqual(before);
  });

  it('draws hold and the idle body', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const hold = await kit.post(kit.admin(), path(screen.id), sample('hold'));
    expect(((await hold.json()) as { view: { screen: string } }).view.screen).toBe('hold');
    const ready = await kit.post(kit.admin(), path(screen.id), sample('ready', { firstName: 'Ana' }));
    expect(((await ready.json()) as { view: { screen: string } }).view.screen).toBe('ready');
  });

  it('refuses a device token: only an admin previews', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const res = await kit.post(screen.headers, path(screen.id), sample('in'));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('is scoped to the admin org', async () => {
    const other = await makeOrg(kit.fx);
    const theirs = await kit.scanner({ deviceRole: 'customer', orgId: other.id });
    const res = await kit.post(kit.admin(), path(theirs.id), sample('in'));
    expect(res.status, await res.clone().text()).toBe(404);
    const unknown = await kit.post(kit.admin(), path('no-such-device'), sample('in'));
    expect(unknown.status).toBe(404);
    const strip = async (r: Response) => (await r.text()).replace(/"requestId":"[^"]*"/, '');
    expect(await strip(res)).toBe(await strip(unknown));
  });

  it('refuses settings the schema rejects', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const res = await kit.post(kit.admin(), path(screen.id), sample('nope'));
    expect(res.status).toBe(422);
  });
});
