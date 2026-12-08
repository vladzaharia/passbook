import { beforeAll, describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { run } from '../../platform/db.ts';
import {
  body,
  code,
  kit,
  makeHelpSession,
  raise,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';

beforeAll(setupActionFixture);

const availableOf = async (headers: Record<string, string>) => {
  const res = await kit.get(headers, '/session');
  expect(res.status, await res.clone().text()).toBe(200);
  return (await body<ScanSession>(res)).help;
};
const setApprovals = (value: string) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'scanning.approvals', ?, 1)`,
    [kit.org.id, value],
  );

describe('session.help.available', () => {
  it('is true for a staff Scanner with help on and a responder, and the raise agrees', async () => {
    const s = await makeHelpSession();
    expect(await availableOf(s.first.headers)).toEqual({ available: true });
    expect((await raise(s.first.headers)).status).toBe(200);
  });

  it('is true for an Operator device', async () => {
    const s = await makeHelpSession();
    await run(
      kit.env.DB,
      "UPDATE scanning_devices SET surface = 'operator', effective_surface = 'operator' WHERE scanner_id = ?",
      [s.first.id],
    );
    expect(await availableOf(s.first.headers)).toEqual({ available: true });
  });

  it('is false for a Screen and a monitor, and the raise refuses; a kiosk never reads the session', async () => {
    const s = await makeHelpSession();
    expect((await kit.get((await s.device('kiosk')).headers, '/session')).status).toBe(403);
    for (const role of ['customer', 'monitor'] as const) {
      const d = await s.device(role);
      expect(await availableOf(d.headers)).toEqual({ available: false });
      const res = await raise(d.headers);
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('HELP_FORBIDDEN');
    }
  });

  it('is false when the plan drops scanning.approvals in Live, and the raise refuses', async () => {
    const s = await makeHelpSession();
    await setApprovals('0');
    try {
      expect(await availableOf(s.first.headers)).toEqual({ available: false });
      const res = await raise(s.first.headers);
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('FEATURE_NOT_INCLUDED');
    } finally {
      await setApprovals('1');
    }
  });

  it('falls back to an org admin when no Desk or Manager can answer, and is false with none', async () => {
    const s = await makeHelpSession();
    await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE org_id = ?', [
      kit.clock.now(),
      kit.org.id,
    ]);
    const headers = (await s.device('scan')).headers;
    expect(await availableOf(headers)).toEqual({ available: true });
    expect((await raise(headers)).status).toBe(200);
    await run(
      kit.env.DB,
      'UPDATE org_memberships SET revoked_at = ? WHERE org_id = ? AND revoked_at IS NULL',
      [kit.clock.now(), kit.org.id],
    );
    expect(await availableOf(headers)).toEqual({ available: false });
    expect(await code(await raise(headers))).toBe('HELP_FORBIDDEN');
  });

  it('lets a door-role requester raise when an enabled Desk answers', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    await s.bind(await s.device('scan'), 'desk');
    expect(await availableOf(s.first.headers)).toEqual({ available: true });
    expect((await raise(s.first.headers)).status).toBe(200);
  });
});
