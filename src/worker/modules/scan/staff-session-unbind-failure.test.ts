import { describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { RACE_EPOCH_STAFF } from './race-tags.ts';
import { setupScanKit } from './test-kit.ts';

vi.mock('./repo-device-staff.ts', async (orig) => ({
  ...(await orig<typeof import('./repo-device-staff.ts')>()),
  unbindStaff: vi.fn(async () => {
    throw new Error('database unavailable');
  }),
}));

describe('a refused sign-in retry whose cleanup fails', () => {
  it('still answers with the original refusal', async () => {
    const kit = await setupScanKit();
    const templateId = await kit.scanTemplate('Check-in', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const scanner = await kit.scanner({
      templateIds: [templateId],
      settings: { staffSignIn: true },
    });
    const person = await kit.staff('door', 'Dana');
    const other = await kit.staff('door', 'Other');
    const { result, fired } = await beforeBatch(
      kit.env,
      RACE_EPOCH_STAFF,
      async (db) => {
        await run(db, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [person.id]);
        await run(
          db,
          "UPDATE scanners SET ownership = 'personal', personal_staff_id = ? WHERE id = ?",
          [other.id, scanner.id],
        );
      },
      () => kit.post(scanner.headers, '/staff', { staffId: person.id, pin: person.pin }),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(((await result.json()) as { code?: string }).code).toBe('SCAN_STAFF_CHANGED');
  });
});
