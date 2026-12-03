import { expect } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/factories.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { first, run } from '../../platform/db.ts';
import { KIOSK_PRESETS } from '../kiosk/presets.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

/** The history table, by name: the number is the integrator's to renumber. */
export const HISTORY = 'scanner_type_changes';
const preset = KIOSK_PRESETS[0];
export const kioskBody = { ...preset?.settings, walkIn: null, presetId: preset?.id };

/** A session on a Business plan with helpers to pair a device and switch its type. */
export function typeSwitchFixture() {
  const fx = scanningSessionsFixture();
  let sessionId = '';
  type View = { id: string; configRevision: number };

  async function setup(name = 'Switch') {
    await fx.setup();
    await setPlan('business');
    sessionId = (await fx.parent(name)).id;
  }
  const setPlan = (planPreset: string) =>
    run(fx.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [
      planPreset,
      fx.kit.org.id,
    ]);
  const path = (id: string) => `/scanning-sessions/${sessionId}/devices/${id}`;
  async function revisionOf(id: string): Promise<number> {
    const detail = (await (await fx.call('GET', `/scanning-sessions/${sessionId}`)).json()) as {
      devices: View[];
    };
    return detail.devices.find((d) => d.id === id)?.configRevision ?? 0;
  }
  async function switchTo(
    id: string,
    type: DeviceType,
    extra: object = {},
    headers?: Record<string, string>,
  ) {
    const body = {
      type,
      revision: await revisionOf(id),
      ...(type === 'kiosk' ? { kiosk: kioskBody } : {}),
      ...extra,
    };
    return fx.call('POST', `${path(id)}/type`, body, headers);
  }
  const stored = (id: string) =>
    first<{ device_role: string; surface: string; effective_surface: string }>(
      fx.kit.env.DB,
      `SELECT s.device_role, d.surface, d.effective_surface FROM scanners s
       JOIN scanning_devices d ON d.scanner_id = s.id WHERE s.id = ?`,
      [id],
    );
  async function deviceAs(type: DeviceType, name: string): Promise<string> {
    const made = await fx.device(sessionId, name);
    if (type !== 'scanner') {
      const res = await switchTo(made.id, type);
      expect(res.status, await res.clone().text()).toBe(200);
    }
    return made.id;
  }
  /** Signs a staff member in on the device the way the sign-in write leaves the row. */
  async function bindStaff(id: string): Promise<string> {
    const staff = await makeScanStaff(fx.kit.fx, {
      orgId: fx.kit.org.id,
      role: 'desk',
      pin: '739204',
    });
    const now = fx.kit.clock.now();
    await run(
      fx.kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
      [staff.id, now, now, now, id],
    );
    return staff.id;
  }
  const staffOf = async (id: string) =>
    (
      await first<{ staff_id: string | null }>(
        fx.kit.env.DB,
        'SELECT staff_id FROM scanners WHERE id = ?',
        [id],
      )
    )?.staff_id ?? null;
  return {
    fx,
    setup,
    setPlan,
    path,
    revisionOf,
    switchTo,
    stored,
    deviceAs,
    bindStaff,
    staffOf,
    get sessionId() {
      return sessionId;
    },
  };
}
