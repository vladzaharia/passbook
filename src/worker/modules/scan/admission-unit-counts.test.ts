import { expect, it } from 'vitest';
import { occurrence } from './admission-units-test-fixture.ts';
import { setSetupWatchStmt } from './repo-setups-test-support.ts';

it('reports first arrivals and occupied places separately without re-entry', async () => {
  const { kit, db, event, pass, act } = await occurrence(2, 2, false, false);
  const monitor = await kit.scanner({ mode: 'test', deviceRole: 'monitor' });
  await setSetupWatchStmt(db, kit.org.id, monitor.id, {
    scannerIds: [],
    allOrg: false,
    eventId: event.id,
  }).run();
  const checkMonitor = async (inNow: number) => {
    const snapshot = await kit.get(monitor.headers, '/live');
    expect(snapshot.status).toBe(200);
    expect(await snapshot.json()).toMatchObject({
      places: [{ place: `event:${event.id}`, inNow, capacity: 2 }],
    });
  };

  const first = await pass();
  const second = await pass();
  await act(first.id);
  expect(await act(second.id)).toMatchObject({
    kind: 'ok',
    counts: { event: { arrived: 2, inside: 2 } },
  });
  await checkMonitor(2);
  expect(await act(first.id, true)).toMatchObject({
    kind: 'ok',
    counts: { event: { arrived: 2, inside: 1 } },
  });
  await checkMonitor(1);
});
