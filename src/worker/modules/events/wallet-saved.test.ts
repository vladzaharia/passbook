import { beforeAll, describe, expect, it } from 'vitest';
import { deviceToken } from '../../../../test/helpers/index.ts';
import { PassDevicesSchema } from '../../../shared/contracts/events.ts';
import { createApp } from '../../app.ts';
import { first } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { spansOfPass } from '../usage/repo-spans.ts';
import { ALL_TYPES, feedOf, seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { hashDevice, recordPassEvent } from './record.ts';
import { type EventAuth, eventAuth, eventStores } from './test-auth-fixtures.ts';

let kit: Kit;
let credentials: EventAuth;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  credentials = await eventAuth(kit);
  app = createApp({ stores: eventStores(kit), clock: kit.clock });
});

describe.each(['google', 'samsung'])('wallet.saved from %s', (provider) => {
  it('adds no webhook event beyond pass.issued', async () => {
    await seedEndpoint(kit.env.DB, { orgId: kit.org.id, eventTypes: ALL_TYPES });
    const pass = await kit.pass();
    await recordPassEvent(kit.ctx, {
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'wallet.saved',
      data: { provider },
    });
    expect((await feedOf(kit.env.DB, pass.id)).map((r) => r.type)).toEqual(['pass.issued']);
  });

  it('opens a live span on its provider and the pass usage row', async () => {
    const pass = await kit.pass();
    const at = kit.clock.now();
    await recordPassEvent(kit.ctx, {
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'wallet.saved',
      data: { provider },
    });
    expect(await spansOfPass(kit.env.DB, pass.orgId, pass.id)).toMatchObject([
      { platform: provider, liveFrom: at, liveTo: null },
    ]);
    expect(
      await first(kit.env.DB, 'SELECT first_taken_at FROM pass_usage WHERE pass_id = ?', [pass.id]),
    ).toEqual({ first_taken_at: at });
  });

  it('leaves an Apple device row unchanged', async () => {
    const pass = await kit.pass();
    const device = `${provider}-device`;
    const registered = await app.request(
      `https://wallet.test/wallet/v1/devices/${device}/registrations/pass.im.plrs.wallet/${pass.serial}`,
      {
        method: 'POST',
        headers: {
          authorization: `ApplePass ${deviceToken(pass)}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ pushToken: 'a'.repeat(64) }),
      },
      kit.env,
    );
    expect(registered.status).toBe(201);
    await recordPassEvent(kit.ctx, {
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'wallet.saved',
      device,
      data: { provider },
    });
    const res = await app.request(
      `https://wallet.test/api/v1/passes/${pass.id}/devices`,
      { headers: credentials.member.session.headers },
      kit.env,
    );
    expect(PassDevicesSchema.parse(await res.json()).devices).toMatchObject([
      { device: await hashDevice(device), status: 'current', lastFetch: null, lastPush: null },
    ]);
  });
});
