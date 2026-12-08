import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import { run } from '../../platform/db.ts';
import { seedNote } from '../status/incident-test-fixtures.ts';
import { activityFixture } from './repo-session-activity-authority-test-fixtures.ts';

type Fixture = Awaited<ReturnType<typeof activityFixture>>;

// A negative updated_at passes the table's checks but not the scanner's timestamp contract.
const unreadable = (f: Fixture, id: string) =>
  run(
    f.kit.env.DB,
    `INSERT INTO status_incidents (id, title, component, audience, status, impact, updated_at, started_at)
     VALUES (?, 'Bad', 'scanning', 'all', 'investigating', 'degraded', -1, 1)`,
    [id],
  );

afterEach(() => vi.restoreAllMocks());

describe('scan session notices tolerate unreadable rows', () => {
  it('answers 200 with the session intact and no notices when the only note is unreadable', async () => {
    const f = await activityFixture({ role: 'door' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await unreadable(f, 'bad-1');
    const res = await f.request('/scan/session', f.scanner.headers);
    expect(res.status).toBe(200);
    const body = ScanSessionSchema.parse(await res.json());
    expect(body.notices).toBeUndefined();
    expect(err.mock.calls.some((c) => String(c[0]).includes('SCAN_NOTICE_UNREADABLE'))).toBe(true);
  });

  it('keeps the valid note and drops the unreadable one', async () => {
    const f = await activityFixture({ role: 'door' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await seedNote(f.kit.env.DB, {
      id: 'good-1',
      title: 'Good',
      component: 'scanning',
      startedAt: 5,
    });
    await unreadable(f, 'bad-2');
    const res = await f.request('/scan/session', f.scanner.headers);
    expect(res.status).toBe(200);
    const body = ScanSessionSchema.parse(await res.json());
    expect(body.notices?.map((n) => n.id)).toEqual(['good-1']);
  });
});
