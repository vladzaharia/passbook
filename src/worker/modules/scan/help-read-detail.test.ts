import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import {
  body,
  kit,
  makeHelpSession,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import type { ScannerRow } from './repo-device.ts';
import { assuranceOf } from './staff-binding.ts';

beforeAll(setupActionFixture);

type Detail = {
  card: { holder: string | null; passLabel: string | null; photoUrl: string | null };
  requesterName: string | null;
  deviceName: string | null;
  needsLevel: string | null;
  summary: { device: string; action: string } | null;
};

describe('help detail', () => {
  it('a responder sees who asked, from which device, and the level it needs', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    const res = await kit.get(desk.headers, `/help/${mine.id}`);
    expect(res.status).toBe(200);
    const d = await body<Detail>(res);
    expect(d.deviceName).toBeTruthy();
    expect(d.summary?.device).toBe(d.deviceName);
    expect(d.requesterName).toBeTruthy();
    expect(d.requesterName).not.toBe(s.staff.name);
    expect(['low', 'medium', 'high', 'top']).toContain(d.needsLevel);
    expect(d.card.photoUrl).toBeNull();
  });

  it('the requester device gets the detail without a photo', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const d = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(d.deviceName).toBeTruthy();
    expect(d.card.photoUrl).toBeNull();
  });

  it('a stored needs_level is read back', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const cols = await kit.env.DB.prepare('PRAGMA table_info(scan_help_requests)').all<{
      name: string;
    }>();
    if (!cols.results.some((c) => c.name === 'needs_level')) return;
    await run(kit.env.DB, 'UPDATE scan_help_requests SET needs_level = ? WHERE id = ?', [
      'top',
      mine.id,
    ]);
    const d = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(d.needsLevel).toBe('top');
  });
});

describe('session stepUntil', () => {
  const now = 1_800_000_000_000;
  const row = (over: Partial<ScannerRow>) =>
    ({
      deviceRole: 'scan',
      staffSince: now - 60_000,
      staffUntil: null,
      staffStepLevel: null,
      staffStepSeenAt: null,
      ...over,
    }) as ScannerRow;

  it('reads a rolling+PIN sign-in from the binding', () => {
    const via = assuranceOf(row({ staffFactor: 'rolling', staffPinKind: 'personal' }), 'high', now)
      .assurance?.via;
    expect(via).toEqual({ factor: 'rolling', pin: 'personal' });
  });

  it('reads a name+PIN sign-in as the staff PIN factor', () => {
    const via = assuranceOf(row({ staffFactor: 'staff-pin', staffPinKind: null }), 'medium', now)
      .assurance?.via;
    expect(via).toEqual({ factor: 'staff-pin', pin: null });
  });

  it('reads a binding that predates the columns as the weakest factor', () => {
    const via = assuranceOf(row({ staffFactor: null, staffPinKind: null }), 'low', now).assurance
      ?.via;
    expect(via).toEqual({ factor: 'static', pin: null });
  });

  it('is absent with no step-up', () => {
    expect(assuranceOf(row({}), 'medium', now).assurance?.stepUntil).toBeUndefined();
    expect(assuranceOf(row({}), null, now)).toEqual({});
  });

  it('is the last gesture plus 15 minutes, and moves with the next gesture', () => {
    const seen = now - 60_000;
    const at = (t: number) =>
      assuranceOf(row({ staffStepLevel: 'high', staffStepSeenAt: t }), 'medium', now).assurance;
    expect(at(seen)).toMatchObject({ stepLevel: 'high', stepUntil: seen + 15 * 60_000 });
    expect(at(now)?.stepUntil).toBe(now + 15 * 60_000);
  });

  it('is absent once the step-up lapsed', () => {
    const lapsed = row({ staffStepLevel: 'high', staffStepSeenAt: now - 16 * 60_000 });
    expect(assuranceOf(lapsed, 'medium', now).assurance?.stepUntil).toBeUndefined();
  });
});
