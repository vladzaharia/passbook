import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { setupScanKit } from './test-kit.ts';

const setNfc = (kit: Awaited<ReturnType<typeof setupScanKit>>, value: string) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'nfc', ?, 1)`,
    [kit.org.id, JSON.stringify(value)],
  );

describe('session input facts', () => {
  it.each([
    ['off', false],
    ['basic', true],
    ['secure', true],
  ])('plan with nfc %s: nfc and externalReaders are %s', async (level, on) => {
    const kit = await setupScanKit();
    await setNfc(kit, level);
    const scanner = await kit.scanner({});
    const res = await kit.get(scanner.headers, '/session');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ inputs: { nfc: on, externalReaders: on } });
  });
});
