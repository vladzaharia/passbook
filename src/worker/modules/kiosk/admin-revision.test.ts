import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { KIOSK_PRESETS } from './presets.ts';

const fx = scanningSessionsFixture();
const preset = KIOSK_PRESETS[0];
beforeAll(async () => {
  await fx.setup();
  await run(fx.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [
    'business',
    fx.kit.org.id,
  ]);
});

type View = { id: string; configRevision: number; kiosk?: { idle: { warnS: number } } | null };

describe('kiosk settings on admin reads', () => {
  it('returns kiosk settings, and a stale revision on PATCH is refused', async () => {
    const s = (await (
      await fx.call('POST', '/scanning-sessions', {
        orgId: fx.kit.org.id,
        name: 'Revision',
        timeZone: 'UTC',
      })
    ).json()) as { id: string };
    const create = await fx.call('POST', `/scanning-sessions/${s.id}/devices`, {
      deviceRole: 'kiosk',
      name: 'Door',
      kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id },
    });
    expect(create.status, await create.clone().text()).toBe(201);
    const k = (await create.json()) as View;
    expect(k.kiosk?.idle).toEqual(preset?.settings.idle);

    const detail = await fx.call('GET', `/scanning-sessions/${s.id}`);
    const listed = ((await detail.json()) as { devices: View[] }).devices.find(
      (d) => d.id === k.id,
    );
    expect(listed?.kiosk?.idle).toEqual(preset?.settings.idle);
    expect(listed?.configRevision).toBe(k.configRevision);

    const path = `/scanning-sessions/${s.id}/devices/${k.id}`;
    const first = await fx.call('PATCH', path, {
      revision: k.configRevision,
      kiosk: { idle: { warnS: 30, resetS: 60 } },
    });
    expect(first.status, await first.clone().text()).toBe(200);
    const next = (await first.json()) as View;
    expect(next.configRevision).not.toBe(k.configRevision);
    const stale = await fx.call('PATCH', path, {
      revision: k.configRevision,
      kiosk: { idle: { warnS: 40, resetS: 80 } },
    });
    await expectProblem(stale, 409, 'SCANNING_DEVICE_CHANGED');
  });
});
