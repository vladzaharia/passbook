import { beforeAll, describe, expect, it } from 'vitest';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { act, kit, out, setupActionFixture, tpl } from './act-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { outcomeCustomer } from './outcome-customer.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const actorOf = (over: Partial<NonNullable<ScanActor['scanner']>> = {}) =>
  ({
    principal: 'scanner',
    terminal: false,
    name: 'Door',
    role: null,
    settings: {},
    scanner: { id: 'scn', deviceRole: 'scan', hasScreens: true, ...over },
  }) as unknown as ScanActor;

const outcomeOf = (over: Partial<ScanOutcome> = {}) =>
  ({
    scanId: 'scan-1',
    kind: 'ok',
    reason: null,
    replay: false,
    action: null,
    card: { passId: 'pass-1', title: 'Ada Lovelace', validUntil: null },
    template: { name: 'Gym card', style: 'generic' },
    ...over,
  }) as unknown as ScanOutcome;

describe('the customer body on an act outcome', () => {
  it('carries it for a staff device with a screen in its org, and not for a plain scanner', async () => {
    const plain = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const first = await out(await act(plain.headers, codeOf(pass)));
    expect(first.kind).toBe('ok');
    expect(first).not.toHaveProperty('customer');

    await kit.scanner({ deviceRole: 'customer' });
    const staff = await kit.scanner({ templateIds: [tpl] });
    const second = await out(
      await kit.post(staff.headers, '/actions?level=2', {
        idempotencyKey: key(),
        input: codeOf(await kit.scanPass(tpl)),
        clientTs: kit.clock.now(),
        actionId: 'auto',
      }),
    );
    expect(second.kind).toBe('ok');
    expect(second.customer).toMatchObject({ screen: 'ok', direction: 'in' });
  });

  it('downgrades to level 1 where the client says nothing: no level-2 keys', async () => {
    await kit.scanner({ deviceRole: 'customer' });
    const staff = await kit.scanner({ templateIds: [tpl] });
    const res = await out(await act(staff.headers, codeOf(await kit.scanPass(tpl))));
    expect(res.customer?.screen).toBe('ok');
    for (const key of ['liveCode', 'direction', 'progress', 'until', 'partial'])
      expect(res.customer).not.toHaveProperty(key);
  });

  it('still scans when the level is unreadable, and reads it as level 1', async () => {
    await kit.scanner({ deviceRole: 'customer' });
    const staff = await kit.scanner({ templateIds: [tpl] });
    const res = await kit.post(staff.headers, '/actions?level=two', {
      idempotencyKey: key(),
      input: codeOf(await kit.scanPass(tpl)),
      clientTs: kit.clock.now(),
      actionId: 'auto',
    });
    expect(res.status).toBe(200);
    const body = await out(res);
    expect(body.customer?.screen).toBe('ok');
    expect(body.customer).not.toHaveProperty('direction');
  });

  it('gives none for a replay, a terminal, a kiosk, a device with no screen or an unknown capability', async () => {
    const ctx = kit.ctx;
    const ok = outcomeOf();
    expect((await outcomeCustomer(ctx, actorOf(), ok, true, 2))?.screen).toBe('ok');
    expect(await outcomeCustomer(ctx, actorOf(), { ...ok, replay: true }, true, 2)).toBeUndefined();
    expect(await outcomeCustomer(ctx, actorOf({ hasScreens: false }), ok, true, 2)).toBeUndefined();
    expect(
      await outcomeCustomer(ctx, actorOf({ hasScreens: undefined }), ok, true, 2),
    ).toBeUndefined();
    expect(
      await outcomeCustomer(ctx, actorOf({ deviceRole: 'kiosk' as 'scan' }), ok, true, 2),
    ).toBeUndefined();
    expect(
      await outcomeCustomer(ctx, { ...actorOf(), terminal: true } as ScanActor, ok, true, 2),
    ).toBeUndefined();
  });

  it('sets liveCode only when the outcome verified it, never on a refusal or a hold', async () => {
    const ctx = kit.ctx;
    const verified = await outcomeCustomer(
      ctx,
      actorOf(),
      outcomeOf({ liveCode: 'verified' }),
      true,
      2,
    );
    expect(verified?.liveCode).toBe(true);
    const plain = await outcomeCustomer(ctx, actorOf(), outcomeOf(), true, 2);
    expect(plain).not.toHaveProperty('liveCode');
    for (const over of [
      { kind: 'refused', reason: 'expired' },
      { kind: 'heads_up', reason: 'already_done' },
    ] as Partial<ScanOutcome>[]) {
      const body = await outcomeCustomer(
        ctx,
        actorOf(),
        outcomeOf({ ...over, liveCode: 'verified' }),
        true,
        2,
      );
      expect(body).not.toHaveProperty('liveCode');
    }
  });

  it('reads a hold as see_desk at level 1, and keeps the identity out of a manual lookup', async () => {
    const ctx = kit.ctx;
    const hold = outcomeOf({ kind: 'heads_up', reason: 'already_done' });
    const two = await outcomeCustomer(ctx, actorOf(), hold, true, 2);
    const one = await outcomeCustomer(ctx, actorOf(), hold, true, 1);
    expect(two?.screen).toBe('hold');
    expect(one?.screen).toBe('see_desk');
    const manual = await outcomeCustomer(ctx, actorOf(), outcomeOf(), false, 2);
    expect(JSON.stringify(manual)).not.toContain('Ada');
  });
});
