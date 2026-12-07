import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { RACE_HISTORY_PAGE } from './race-tags.ts';
import { activityFixture, attach } from './repo-session-activity-authority-test-fixtures.ts';
import { tripsFrom } from './trips-test-support.ts';

const PAGE = RACE_HISTORY_PAGE;
const AUTHORIZED = /AS authorized/;

/*
 * Sequential D1 round trips of the scanner's history, session and activity reads, counted from the
 * first statement of the read. A page that holds a pass adds one trip for the keyset and the
 * manifests; an empty page is one trip.
 */
describe('scanner history round trips', () => {
  it('recent is the page batch, then the manifests with the keyset', async () => {
    const f = await activityFixture({ role: 'manager' });
    const { trips } = await tripsFrom(f.kit.env, PAGE, async () => {
      expect((await f.request('/scan/scans?limit=10', f.scanner.headers)).status).toBe(200);
    });
    expect(trips).toBe(2);
  });

  it('summary is the page batch with the totals, then the manifests with the keyset', async () => {
    const f = await activityFixture({ role: 'manager' });
    const { trips } = await tripsFrom(f.kit.env, PAGE, async () => {
      expect((await f.request('/scan/summary', f.scanner.headers)).status).toBe(200);
    });
    expect(trips).toBe(2);
  });

  it('device and console activity take two trips from their page statement', async () => {
    const f = await activityFixture({ role: 'manager' });
    for (const read of [f.device, f.console]) {
      const { trips } = await tripsFrom(f.kit.env, PAGE, async () => {
        expect((await read()).status).toBe(200);
      });
      expect(trips).toBe(2);
    }
  });

  it('an empty history is one trip each', async () => {
    const f = await activityFixture({ role: 'manager', record: false });
    for (const run of [
      () => f.request('/scan/scans?limit=10', f.scanner.headers),
      () => f.request('/scan/summary', f.scanner.headers),
      f.device,
      f.console,
    ]) {
      const { trips } = await tripsFrom(f.kit.env, PAGE, async () => {
        expect((await run()).status).toBe(200);
      });
      expect(trips).toBe(1);
    }
  });

  it('the first session read of a fresh device takes three trips: the batch, then the key insert', async () => {
    const f = await activityFixture({ role: 'manager' });
    const { trips } = await tripsFrom(f.kit.env, AUTHORIZED, async () => {
      expect((await f.request('/scan/session', f.scanner.headers)).status).toBe(200);
    });
    expect(trips).toBe(3);
  });

  it('a later session read takes two trips: the seal key rides the batch', async () => {
    const f = await activityFixture({ role: 'manager' });
    expect((await f.request('/scan/session', f.scanner.headers)).status).toBe(200);
    const { trips } = await tripsFrom(f.kit.env, AUTHORIZED, async () => {
      expect((await f.request('/scan/session', f.scanner.headers)).status).toBe(200);
    });
    expect(trips).toBe(2);
  });

  it('an Operator session with linked Scanners takes the same two trips', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    await run(
      f.kit.env.DB,
      "UPDATE scanning_devices SET surface='operator', effective_surface='operator' WHERE scanner_id=?",
      [f.scanner.id],
    );
    expect((await f.request('/scan/session', f.scanner.headers)).status).toBe(200);
    const { trips } = await tripsFrom(f.kit.env, AUTHORIZED, async () => {
      const res = await f.request('/scan/session', f.scanner.headers);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { linked?: unknown[] }).linked).toHaveLength(1);
    });
    expect(trips).toBe(2);
  });
});
