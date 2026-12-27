import { expect, it } from 'vitest';
import {
  GuestTicketPageSchema,
  type GuestTicketRequest,
} from '../../../shared/contracts/scan-guest-tickets.ts';
import { createApp } from '../../app.ts';
import { first } from '../../platform/db.ts';
import { occurrence } from './admission-units-test-fixture.ts';
import { ORIGIN, startScanCredentialTransfer } from './test-kit.ts';

async function setup() {
  const f = await occurrence(8, 12);
  const app = createApp({ stores: f.kit.fake.stores, clock: f.kit.clock });
  const path = `${ORIGIN}/api/v1/scan-events/${f.event.id}/guest-tickets`;
  const headers = f.kit.fake.admin({ mode: 'test' });
  const request = (body?: GuestTicketRequest, auth = headers, cursor?: string) =>
    app.request(
      cursor ? `${path}?cursor=${cursor}` : path,
      {
        method: body ? 'POST' : 'GET',
        headers: { ...auth, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      f.kit.env,
    );
  const list = async (cursor?: string) => {
    const res = await request(undefined, headers, cursor);
    expect(res.status, await res.clone().text()).toBe(200);
    return GuestTicketPageSchema.parse(await res.json());
  };
  return { ...f, request, list };
}

it('assigns exactly one Test ticket to the selected event pass and no holder data', async () => {
  const f = await setup();
  expect((await f.list()).items).toEqual([]);
  const ticket = await f.pass();
  const page = await f.list();
  const choice = {
    passId: ticket.id,
    ownerGeneration: ticket.ownerGeneration,
    eventRevision: page.eventRevision,
  };
  expect(page.items).toEqual([
    { passId: ticket.id, ownerGeneration: ticket.ownerGeneration, assigned: false },
  ]);
  expect(JSON.stringify(page)).not.toContain(ticket.scanCode);
  expect(page.nextCursor).toBeNull();
  expect((await f.list(ticket.id)).items).toEqual([]);
  expect((await f.request(choice, f.kit.fake.admin({ mode: 'live' }))).status).toBe(403);
  expect((await f.request(choice, f.kit.fake.session({ mode: 'test' }))).status).toBe(403);
  for (const invalid of [
    { eventRevision: choice.eventRevision + 1 },
    { ownerGeneration: choice.ownerGeneration + 1 },
    { passId: f.kit.ctx.ids.id() },
  ])
    expect((await f.request({ ...choice, ...invalid })).status).toBe(409);
  const assigned = await f.request(choice);
  expect(assigned.status, await assigned.clone().text()).toBe(200);
  expect(await assigned.json()).toEqual({ ...page.items[0], assigned: true });
  expect(await (await f.request(choice)).json()).toEqual({ ...page.items[0], assigned: true });
  expect((await f.list()).items).toEqual([{ ...page.items[0], assigned: true }]);
  expect(
    await first(
      f.db,
      'SELECT count(*) AS n FROM ticket_reservations WHERE scope_id=? AND pass_id=? AND state=?',
      [f.event.id, ticket.id, 'held'],
    ),
  ).toEqual({ n: 1 });
});

it('refuses a previous owner generation or a pass already used for this event', async () => {
  const f = await setup();
  const moving = await f.pass();
  const admitted = await f.pass();
  const { eventRevision } = await f.list();
  const transfer = await startScanCredentialTransfer(f.kit, moving.id);
  expect(transfer.state).toBe('completed');
  await f.act(admitted.id);
  for (const ticket of [moving, admitted]) {
    expect(
      (
        await f.request({
          passId: ticket.id,
          ownerGeneration: ticket.ownerGeneration,
          eventRevision,
        })
      ).status,
    ).toBe(409);
  }
  expect((await f.list()).items).toEqual([
    { passId: moving.id, ownerGeneration: moving.ownerGeneration + 1, assigned: false },
  ]);
});
