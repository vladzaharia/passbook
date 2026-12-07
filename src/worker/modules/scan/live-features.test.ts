import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeTemplate, setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { liveNeeds } from './live-features.ts';
import {
  admin,
  consoleCall,
  create,
  env,
  f,
  orgId,
  persistApprovedTemplate,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

// Go live leaves the Test waiver (billing AD5).
describe('liveNeeds', () => {
  it('names the waived keys a scanner uses, by role and settings', () => {
    expect(liveNeeds('scan', { flow: 'auto' })).toEqual([]);
    expect(liveNeeds('kiosk', {})).toEqual([{ key: 'scanning.selfCheckIn' }]);
    expect(liveNeeds('kiosk', { walkIn: { templateId: 't' } })).toEqual([
      { key: 'scanning.selfCheckIn' },
      { key: 'scanning.kioskWalkIn' },
    ]);
    expect(liveNeeds('kiosk', { entries: { walkIn: true } })).toContainEqual({
      key: 'scanning.kioskWalkIn',
    });
    expect(liveNeeds('customer', null)).toEqual([{ key: 'scanning.display' }]);
    expect(liveNeeds('monitor', {})).toEqual([]);
    expect(liveNeeds('scan', {}, 'operator')).toEqual([{ key: 'scanning.desk' }]);
    expect(liveNeeds('scan', {}, 'phone')).toEqual([]);
    expect(liveNeeds('scan', { direction: 'both', approvals: 'desk' })).toEqual([
      { key: 'scanning.rules', want: 'inout' },
      { key: 'scanning.approvals' },
    ]);
    expect(liveNeeds('scan', { direction: 'out', hardLimit: true })).toEqual([
      { key: 'scanning.rules', want: 'capacity' },
    ]);
  });
});

setupScannerFixture();

const plan = async (value: string | null) => {
  await run(
    env.DB,
    `INSERT OR REPLACE INTO entitlement_presets (preset, key, value)
     SELECT preset, 'scanning.approvals', '0' FROM org_entitlements WHERE org_id = ?`,
    [orgId],
  );
  if (value !== null)
    await run(
      env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
       VALUES (?, 'scanning.approvals', ?, 1)`,
      [orgId, value],
    );
};

const testScanner = async () => {
  const { body } = await create({ name: 'Request desk' }, admin('test'));
  await run(
    env.DB,
    `UPDATE scanners SET settings = json_set(settings, '$.approvals', 'desk') WHERE id = ?`,
    [body.id],
  );
  return body.id;
};

const goLive = (id: string) => consoleCall('POST', `/${id}/mode`, { mode: 'live' }, admin('test'));

describe('Go live re-checks the waived features in Live', () => {
  it('refuses a Test scanner whose feature the Live plan lacks, naming it', async () => {
    await plan(null);
    const id = await testScanner();
    const res = await goLive(id);
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    expect(((await res.json()) as { feature?: string }).feature).toBe('scanning.approvals');
    const row = await env.DB.prepare('SELECT mode FROM scanners WHERE id = ?').bind(id).first();
    expect(row?.mode).toBe('test');
  });

  it('moves it when the Live plan has the feature', async () => {
    await plan('1');
    const id = await testScanner();
    expect((await goLive(id)).status).toBe(200);
  });

  it('never checks a move to Test', async () => {
    await plan('1');
    const id = await testScanner();
    expect((await goLive(id)).status).toBe(200);
    await plan('0');
    expect((await consoleCall('POST', `/${id}/mode`, { mode: 'test' })).status).toBe(200);
  });
});

describe('Go live for a kiosk reads its own settings', () => {
  it('refuses a leaving kiosk whose plan lacks in/out', async () => {
    await run(
      env.DB,
      `INSERT OR REPLACE INTO entitlement_presets (preset, key, value)
       SELECT preset, 'scanning.rules', '0' FROM org_entitlements WHERE org_id = ?`,
      [orgId],
    );
    await run(env.DB, `DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = ?`, [
      orgId,
      'scanning.rules',
    ]);
    const { body } = await create({ name: 'Lobby' }, admin('test'));
    await run(
      env.DB,
      `UPDATE scanners SET device_role = 'kiosk', settings = json_set(settings, '$.kiosk', json('{"direction":"both","entries":{}}')) WHERE id = ?`,
      [body.id],
    );
    const res = await goLive(body.id);
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    expect(((await res.json()) as { feature?: string }).feature).toBe('scanning.rules');
  });
});

describe('Go live for a leaving kiosk needs in/out tracking', () => {
  const kiosk = async (checkIn: string) => {
    await setLimit(env.DB, orgId, 'scanning.selfCheckIn', 1);
    await run(
      env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.rules', '"inout"', 1)`,
      [orgId],
    );
    const { body } = await create({ name: 'Lobby' }, admin('test'));
    await run(
      env.DB,
      `UPDATE scanners SET device_role = 'kiosk', settings = json_set(json_set(settings, '$.kiosk', json('{"direction":"both","entries":{}}')), '$.checkIn', json(?)) WHERE id = ?`,
      [checkIn, body.id],
    );
    return body.id;
  };

  it('refuses a both-ways kiosk without Track in / out', async () => {
    const res = await goLive(await kiosk('{}'));
    await expectProblem(res, 422, 'KIOSK_DIRECTION_NEEDS_TRACKING');
  });

  it('moves it with Track in / out on', async () => {
    expect((await goLive(await kiosk('{"mode":"in_out"}'))).status).toBe(200);
  });
});

describe('Go live with a custom scan screen the plan lacks', () => {
  it('names the template and the fix', async () => {
    await run(
      env.DB,
      `INSERT OR REPLACE INTO entitlement_presets (preset, key, value)
       SELECT preset, 'scanning.displayCustom', '0' FROM org_entitlements WHERE org_id = ?`,
      [orgId],
    );
    await run(env.DB, `DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = ?`, [
      orgId,
      'scanning.displayCustom',
    ]);
    const t = makeTemplate({ id: f.ids.id(), orgId });
    t.resolved.manifest = {
      ...t.resolved.manifest,
      name: 'Boulder wall pass',
      scan: { display: { v: 1 } },
    } as typeof t.resolved.manifest;
    await persistApprovedTemplate(t);
    const { body } = await create({ name: 'Boulder wall' }, admin('test'));
    const res = await goLive(body.id);
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    const problem = (await res.json()) as { feature?: string; detail?: string };
    expect(problem.feature).toBe('scanning.displayCustom');
    expect(problem.detail).toBe(
      "Your plan doesn't include custom scan screens: remove the screen from Boulder wall pass, or change plan.",
    );
  });
});
