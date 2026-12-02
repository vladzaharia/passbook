import { beforeEach, describe, expect, it, vi } from 'vitest';
import { first } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { CANDIDATE_LIMIT } from './repo-lookup.ts';

const calls = vi.hoisted(() => ({ resolve: 0 }));

vi.mock('../scan/resolve-outcome.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../scan/resolve-outcome.ts')>();
  return {
    ...real,
    resolveOutcome: (...args: Parameters<typeof real.resolveOutcome>) => {
      calls.resolve += 1;
      return real.resolveOutcome(...args);
    },
  };
});

let kit: ScanKit;
let templateId: string;

beforeEach(async () => {
  calls.resolve = 0;
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

describe('find me upkeep', () => {
  it('shows four admissible rows when the newest candidates are not admissible', async () => {
    const k = await pairKiosk(kit, templateId);
    const other = await kit.scanTemplate('Spa', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const mail = { holderEmail: 'family@example.com' };
    for (let i = 0; i < 4; i++) {
      kit.clock.advance(1_000);
      await kit.scanPass(templateId, { firstName: `P${i}` }, mail);
    }
    // The door does not take this template, and these passes are the newest: they come first.
    for (let i = 0; i < 5; i++) {
      kit.clock.advance(1_000);
      await kit.scanPass(other, { firstName: `X${i}` }, mail);
    }
    const res = await kit.post(k.headers, '/kiosk/lookup', {
      kind: 'email',
      value: 'family@example.com',
    });
    expect(res.status).toBe(200);
    const view = (await res.json()) as { screen: string; rows?: { firstName: string }[] };
    expect(view.screen).toBe('choose');
    expect(view.rows?.map((r) => r.firstName).sort()).toEqual(['P0', 'P1', 'P2', 'P3']);
    expect(calls.resolve).toBeLessThanOrEqual(CANDIDATE_LIMIT);
  });

  it('leaves the staff binding idle timer alone on a guest lookup', async () => {
    const staff = await kit.staff('desk');
    const seen = kit.clock.now() - 14 * 60_000 - 30_000;
    const k = await pairKiosk(
      kit,
      templateId,
      {},
      { staffId: staff.id, staffSeenAt: seen, settings: { staffSignIn: true } },
    );
    const res = await kit.post(k.headers, '/kiosk/lookup', {
      kind: 'email',
      value: 'a@example.com',
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const row = await first<{ staff_seen_at: number }>(
      kit.env.DB,
      'SELECT staff_seen_at FROM scanners WHERE id = ?',
      [k.id],
    );
    expect(row?.staff_seen_at).toBe(seen);
  });
});
