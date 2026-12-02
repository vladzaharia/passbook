import { beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

const seen: Pick<ScanActor, 'staff'>[] = [];
vi.mock('./lookup.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lookup.ts')>();
  return {
    ...real,
    kioskLookup: (...args: Parameters<typeof real.kioskLookup>) => {
      seen.push({ staff: args[1].staff });
      return real.kioskLookup(...args);
    },
  };
});

let kit: ScanKit;

beforeEach(async () => {
  seen.length = 0;
  kit = await setupScanKit();
});

describe('kiosk principal (K-D4)', () => {
  it('runs lookup as the device while a manager is signed in', async () => {
    const templateId = await kit.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const boss = await kit.staff('manager');
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ? WHERE id = ?',
      [boss.id, now, now, k.id],
    );
    const res = await kit.post(k.headers, '/kiosk/lookup', { kind: 'email', value: 'a@b.co' });
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.staff).toBeNull();
  });
});
