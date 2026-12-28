import { describe, expect, it } from 'vitest';
import type { GuestVisit, IncludedGuest } from '../../../shared/contracts/scan-guest-visit.ts';
import { first, run } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { key, startScanCredentialTransfer } from './test-kit.ts';

async function admitted(lists = false, mixed = false) {
  const f = await partyFixture(true, lists);
  const approval = mixed ? (await f.mixed()).approval : await f.confirm();
  expect((await f.redeem(approval.id)).status).toBe(200);
  const { kit, entry, selection } = f;
  const path = '/parties/included';
  const read = async (id = selection.passId) => {
    const response = await kit.get(entry.headers, `${path}?passId=${id}`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    return response.json<IncludedGuest[]>();
  };
  const move = (data: GuestVisit) => kit.post(entry.headers, `${path}/visit`, data);
  const counts = async (places: number) => {
    expect(await f.totals()).toMatchObject([
      { committed: 3, counted: 3 },
      { committed: places, counted: places },
    ]);
    expect(
      await first(f.db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]),
    ).toEqual({ used: mixed ? 1 : 2 });
  };
  return { ...f, read, move, counts, path };
}

function visit(guest: IncludedGuest, direction: GuestVisit['direction'] = 'out'): GuestVisit {
  return {
    unitId: guest.unitId,
    visitId: guest.visitId,
    direction,
    confirmed: true,
    idempotencyKey: key(),
  };
}

describe('named staff moves one included guest', () => {
  it('counts the member and each guest separately through departure and reentry', async () => {
    const f = await admitted(true);
    const [one, two] = await f.read();
    if (!one || !two) throw new Error('missing guest');
    expect([one, two]).toMatchObject([
      { number: 1, inside: true, canReturn: false },
      { number: 2, inside: true, canReturn: false },
    ]);
    await f.counts(3);
    expect(await f.act(f.selection.passId, true)).toMatchObject({ kind: 'ok' });
    await f.counts(2);
    expect(await f.read()).toEqual([one, two]);
    const departure = visit(one);
    const won = await f.move(departure);
    expect(won.status, await won.clone().text()).toBe(200);
    const receipt = await won.json<{ receiptId: string; replay: boolean }>();
    expect(receipt.replay).toBe(false);
    expect(await (await f.move(departure)).json()).toEqual({ ...receipt, replay: true });
    await f.counts(1);
    expect(await f.read()).toEqual([{ ...one, inside: false }, two]);
    expect((await f.move(visit(one, 'in'))).status).toBe(409);
    expect((await f.move(visit(two))).status).toBe(200);
    await f.counts(0);
    expect(await f.act(f.selection.passId)).toMatchObject({ kind: 'ok' });
    await f.counts(1);
    expect(await f.read()).toEqual([
      { ...one, inside: false, canReturn: true },
      { ...two, inside: false, canReturn: true },
    ]);
    const returning = visit(one, 'in');
    const returned = await f.move(returning);
    expect(returned.status, await returned.clone().text()).toBe(200);
    expect(await (await f.move(returning)).json()).toMatchObject({ replay: true });
    await f.counts(2);
    const [current] = await f.read();
    if (!current) throw new Error('missing guest');
    expect(current).toMatchObject({ unitId: one.unitId, inside: true, canReturn: false });
    expect(current.visitId).not.toEqual(one.visitId);
    expect((await f.move(visit(one))).status).toBe(409);
    expect((await f.move(visit(two, 'in'))).status).toBe(200);
    await f.counts(3);
    expect((await f.move(visit(current))).status).toBe(200);
    await f.counts(2);
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM admission_guest_movements WHERE scope_id=?', [
        f.event.id,
      ]),
    ).toEqual({ n: 5 });
  });

  it('fences stale or competing confirmations, and rejects key reuse on another unit', async () => {
    const f = await admitted();
    const [one, two] = await f.read();
    if (!one || !two) throw new Error('missing guest');
    const same = visit(one);
    const results = await Promise.all([f.move(same), f.move(same)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const receipts = await Promise.all(
      results.map((r) => r.json<{ receiptId: string; replay: boolean }>()),
    );
    expect(receipts[0]?.receiptId).toBe(receipts[1]?.receiptId);
    expect(receipts.filter((r) => !r.replay)).toHaveLength(1);
    expect((await f.move({ ...visit(two), idempotencyKey: same.idempotencyKey })).status).toBe(409);
    expect((await f.move({ ...visit(two), visitId: one.visitId })).status).toBe(409);
    expect((await f.move(visit(one))).status).toBe(409);
    expect((await f.move(visit(two, 'in'))).status).toBe(409);
    await f.counts(2);
    const exits = await Promise.all([f.move(visit(two)), f.move(visit(two))]);
    expect(exits.map((r) => r.status).sort()).toEqual([200, 409]);
    await f.counts(1);
  });

  it('offers only an included guest and refuses a ticket, wrong event, or missing confirmation', async () => {
    const f = await admitted(false, true);
    const [guest] = await f.read();
    if (!guest) throw new Error('missing guest');
    expect(await f.read()).toEqual([{ ...guest, number: 1 }]);
    const ticket = await first<{ unitId: string; visitId: string; passId: string }>(
      f.db,
      `SELECT u.id AS unitId,v.id AS visitId,u.pass_id AS passId FROM admission_party_lines l
        JOIN admission_units u ON u.id=l.unit_id JOIN admission_visits v ON v.unit_id=u.id
        WHERE l.scope_id=? AND l.role='guest'`,
      [f.event.id],
    );
    if (!ticket) throw new Error('missing ticket');
    expect(await f.read(ticket.passId)).toEqual([]);
    expect(
      (await f.move({ ...visit(guest), unitId: ticket.unitId, visitId: ticket.visitId })).status,
    ).toBe(409);
    const { confirmed: _, ...missing } = visit(guest);
    expect((await f.kit.post(f.entry.headers, `${f.path}/visit`, missing)).status).toBe(422);
    const other = await f.kit.scanner({ mode: 'test', eventId: f.event.id });
    expect((await f.kit.post(other.headers, `${f.path}/visit`, visit(guest))).status).toBe(403);
    expect((await f.kit.get(other.headers, `${f.path}?passId=${f.selection.passId}`)).status).toBe(
      403,
    );
    await f.counts(3);
  });

  it('keeps a second staffed occurrence and organization out of the original party', async () => {
    const f = await admitted();
    const other = await admitted(true);
    const [one] = await f.read();
    if (!one) throw new Error('missing guest');
    expect(other.kit.org.id).not.toBe(f.kit.org.id);
    expect(await other.read(f.selection.passId)).toEqual([]);
    expect((await other.move(visit(one))).status).toBe(409);
    await other.counts(3);
    await f.counts(3);
  });

  it('uses a free, unreserved place and the original allowance period on each return', async () => {
    const f = await admitted();
    const [one] = await f.read();
    if (!one) throw new Error('missing guest');
    expect((await f.move(visit(one))).status).toBe(200);
    await run(
      f.db,
      "UPDATE admission_capacity SET delegated=1 WHERE scope_id=? AND dimension='places'",
      [f.event.id],
    );
    expect((await f.move(visit(one, 'in'))).status).toBe(409);
    expect((await f.read())[0]).toMatchObject({ inside: false, canReturn: false });
    await run(
      f.db,
      "UPDATE admission_capacity SET delegated=0 WHERE scope_id=? AND dimension='places'",
      [f.event.id],
    );
    expect((await f.read())[0]).toMatchObject({ inside: false, canReturn: true });
    await run(f.db, 'UPDATE membership_allowances SET until_ms=? WHERE id=?', [
      f.ctx.clock.now(),
      f.allowance,
    ]);
    expect((await f.move(visit(one, 'in'))).status).toBe(409);
    await f.counts(2);
  });

  it('allows a confirmed departure after the sponsor changes but never reactivates the old grant', async () => {
    const f = await admitted();
    const [one] = await f.read();
    if (!one) throw new Error('missing guest');
    await startScanCredentialTransfer(f.kit, f.selection.passId);
    expect((await f.move(visit(one))).status).toBe(200);
    expect((await f.move(visit(one, 'in'))).status).toBe(409);
    expect((await f.read())[0]).toMatchObject({ inside: false, canReturn: false });
    await f.counts(2);
  });
});
