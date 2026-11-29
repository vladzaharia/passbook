import { beforeAll, describe, expect, it } from 'vitest';
import { PassDevicesSchema } from '../../../shared/contracts/events.ts';
import { createApp } from '../../app.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { ALL_TYPES, feedOf, seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { recordPassEvent } from './record.ts';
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

  it('leaves the Apple device list empty', async () => {
    const pass = await kit.pass();
    await recordPassEvent(kit.ctx, {
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'wallet.saved',
      device: `${provider}-device`,
      data: { provider },
    });
    const res = await app.request(
      `https://wallet.test/api/v1/passes/${pass.id}/devices`,
      { headers: credentials.member.session.headers },
      kit.env,
    );
    expect(PassDevicesSchema.parse(await res.json()).devices).toEqual([]);
  });
});
