import { beforeEach, describe, expect, it, vi } from 'vitest';
import { first } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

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
  it('resolves at most four candidates for a value shared by more', async () => {
    const k = await pairKiosk(kit, templateId);
    for (let i = 0; i < 7; i++)
      await kit.scanPass(templateId, { firstName: `P${i}` }, { holderEmail: 'family@example.com' });
    const res = await kit.post(k.headers, '/kiosk/lookup', {
      kind: 'email',
      value: 'family@example.com',
    });
    expect(res.status).toBe(200);
    expect(calls.resolve).toBeGreaterThan(0);
    expect(calls.resolve).toBeLessThanOrEqual(4);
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
