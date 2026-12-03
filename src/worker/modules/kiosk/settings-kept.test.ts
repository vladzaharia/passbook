import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import type { ScanActor } from '../scan/guard.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { kioskSettingsOf } from './lookup-gate.ts';
import { KIOSK_PRESETS } from './presets.ts';

const fx = scanningSessionsFixture();
beforeAll(fx.setup);

const preset = KIOSK_PRESETS[0];
const actorOf = (deviceRole: string, settings: string) =>
  ({ scanner: { deviceRole, settings } }) as unknown as ScanActor;
const stored = async (id: string) => {
  const row = await first<{ settings: string }>(
    fx.kit.env.DB,
    'SELECT settings FROM scanners WHERE id = ?',
    [id],
  );
  return JSON.parse(row?.settings ?? '{}') as { kiosk?: unknown; lookup?: boolean };
};

describe('kiosk settings on every device row', () => {
  it('keeps them through session and device edits on a non-kiosk row, hidden from its DTO, and restores them', async () => {
    await run(fx.kit.env.DB, "UPDATE org_entitlements SET preset = 'business' WHERE org_id = ?", [
      fx.kit.org.id,
    ]);
    const admin = fx.fake.admin();
    const res = await fx.call(
      'POST',
      '/scanning-sessions',
      { orgId: fx.kit.org.id, name: 'S', timeZone: 'UTC' },
      admin,
    );
    const s = (await res.json()) as { id: string };
    const add = await fx.call(
      'POST',
      `/scanning-sessions/${s.id}/devices`,
      {
        deviceRole: 'kiosk',
        name: 'Door',
        kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id },
      },
      admin,
    );
    expect(add.status, await add.clone().text()).toBe(201);
    const k = (await add.json()) as { id: string };
    const before = (await stored(k.id)).kiosk;
    const raw = async () =>
      (
        await first<{ settings: string }>(
          fx.kit.env.DB,
          'SELECT settings FROM scanners WHERE id = ?',
          [k.id],
        )
      )?.settings ?? '{}';
    expect(kioskSettingsOf(actorOf('kiosk', await raw()))).not.toBeNull();

    await run(fx.kit.env.DB, "UPDATE scanners SET device_role = 'scan' WHERE id = ?", [k.id]);
    const edit = await fx.call(
      'PATCH',
      `/scanning-sessions/${s.id}`,
      { settings: { lookup: false } },
      admin,
    );
    expect(edit.status, await edit.clone().text()).toBe(200);
    expect(await stored(k.id)).toMatchObject({ lookup: false, kiosk: before });
    for (const role of ['scan', 'customer', 'monitor'])
      expect(kioskSettingsOf(actorOf(role, await raw()))).toBeNull();

    const patch = await fx.call(
      'PATCH',
      `/scanning-sessions/${s.id}/devices/${k.id}`,
      { name: 'Door 2', overrides: {} },
      admin,
    );
    expect(patch.status, await patch.clone().text()).toBe(200);
    const dto = (await patch.json()) as Record<string, unknown>;
    expect(dto).not.toHaveProperty('kiosk');
    expect(JSON.stringify(dto)).not.toContain('presetId');
    expect((await stored(k.id)).kiosk).toEqual(before);

    await run(fx.kit.env.DB, "UPDATE scanners SET device_role = 'kiosk' WHERE id = ?", [k.id]);
    expect((await stored(k.id)).kiosk).toEqual(before);
    expect(kioskSettingsOf(actorOf('kiosk', await raw()))).not.toBeNull();
  });
});
