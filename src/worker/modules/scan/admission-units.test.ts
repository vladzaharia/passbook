import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { occurrence } from './admission-units-test-fixture.ts';
import { eventTotalsStmt } from './repo-event-attendance.ts';
import { key } from './test-kit.ts';

describe('one unit per entrant', () => {
  it('counts only the current visit for places and never spends a second arrival on return', async () => {
    const { kit, db, event, pass, act, totals } = await occurrence(1, 1);
    const firstPass = await pass();
    const next = await pass();
    const operation = key();
    expect(await act(firstPass.id, false, operation)).toMatchObject({ kind: 'ok' });
    expect(await act(firstPass.id, false, operation)).toMatchObject({ replay: true });
    expect(await act(next.id)).toMatchObject({ reason: 'capacity_full' });
    expect(await act(firstPass.id, true)).toMatchObject({ kind: 'ok' });
    expect(await totals()).toEqual([
      { dimension: 'arrivals', maximum: 1, committed: 1, counted: 1 },
      { dimension: 'places', maximum: 1, committed: 0, counted: 0 },
    ]);
    expect(await act(next.id)).toMatchObject({ reason: 'capacity_full' });
    expect(await act(firstPass.id)).toMatchObject({ kind: 'ok' });
    expect(await eventTotalsStmt(db, kit.org.id, 'test', event.id).first()).toEqual({
      arrived: 1,
      inside: 1,
    });
    expect(
      await first(db, 'SELECT count(*) AS n FROM admission_visits WHERE scope_id=?', [event.id]),
    ).toEqual({ n: 2 });
    expect(
      await first(db, 'SELECT count(*) AS n FROM admission_units WHERE scope_id=?', [event.id]),
    ).toEqual({ n: 1 });
    await expect(
      run(db, 'UPDATE scan_events SET capacity=2 WHERE id=?', [event.id]),
    ).rejects.toThrow(/admission dimensions are immutable/);
  });
  it('keeps two assigned seats independent and refuses a duplicate seat', async () => {
    const { kit, db, event, pass, act, totals } = await occurrence(2, 2);
    const a = await pass();
    const b = await pass();
    const c = await pass();
    const seat = async (id: string, label: string) =>
      run(
        db,
        `INSERT INTO event_seats
      (id,org_id,mode,scope_id,section,row_label,seat_label) VALUES (?,?,'test',?,'A','1',?)`,
        [id, kit.org.id, event.id, label],
      );
    const one = kit.ctx.ids.id();
    const two = kit.ctx.ids.id();
    await seat(one, '1');
    await seat(two, '2');
    const reserve = (passId: string, seatId: string, unit: number) =>
      run(
        db,
        `INSERT INTO ticket_reservations
      (id,org_id,mode,scope_id,seat_id,pass_id,order_ref,unit_no,state)
      VALUES (?,?,'test',?,?,?,'order',?,'held')`,
        [kit.ctx.ids.id(), kit.org.id, event.id, seatId, passId, unit],
      );
    await reserve(a.id, one, 1);
    await reserve(b.id, two, 2);
    await expect(reserve(c.id, one, 3)).rejects.toThrow(/UNIQUE/);
    expect(await act(a.id)).toMatchObject({ kind: 'ok' });
    expect(await act(b.id)).toMatchObject({ kind: 'ok' });
    expect(await act(c.id)).toMatchObject({ reason: 'capacity_full' });
    expect(await totals()).toEqual([
      { dimension: 'arrivals', maximum: 2, committed: 2, counted: 2 },
      { dimension: 'places', maximum: 2, committed: 2, counted: 2 },
    ]);
    expect(
      await first(
        db,
        "SELECT count(*) AS n FROM ticket_reservations WHERE scope_id=? AND state='used'",
        [event.id],
      ),
    ).toEqual({ n: 2 });
  });
});
