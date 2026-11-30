import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { ENTITLEMENT_KEYS } from '../../../shared/contracts/entitlements.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { assertLiveFeatures, liveNeeds } from './live-features.ts';
import {
  admin,
  clock,
  consoleCall,
  create,
  env,
  orgId,
  send,
  setupScannerFixture,
  templateId,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

const setPlan = (preset: string) =>
  run(env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, orgId]);
const refused = async (settings: Record<string, unknown>, headers = admin()) =>
  expectProblem((await create({ settings }, headers)).res, 403, 'FEATURE_NOT_INCLUDED');
const created = async (settings: Record<string, unknown>, headers = admin()) => {
  const { res } = await create({ settings }, headers);
  expect(res.status, await res.clone().text()).toBe(201);
};

describe('scanning.rules levels, checked at rule save', () => {
  it('Live: basic refuses in/out and capacity, in/out refuses capacity, capacity accepts both', async () => {
    await setPlan('trial');
    await refused({ direction: 'out' });
    await refused({ hardLimit: true });
    await setPlan('starter');
    await created({ direction: 'both' });
    await refused({ hardLimit: true });
    await setPlan('business');
    await created({ direction: 'out' });
    await created({ hardLimit: true });
  });

  it.each([{ direction: 'both' }, { hardLimit: true }])('Test: %o saves on any plan', async (s) => {
    await setPlan('trial');
    await created(s, admin('test'));
  });
});

describe('scanning.approvals', () => {
  it('Live refuses approvals below the plan, Test saves them', async () => {
    await setPlan('starter');
    await refused({ approvals: 'desk' });
    await created({ approvals: 'desk' }, admin('test'));
    await setPlan('standard');
    await created({ approvals: 'desk' });
  });
});

describe('scanning.display', () => {
  const setup = async (mode?: 'test') => {
    clock.advance(1);
    const source = (await create({}, admin(mode))).body;
    return send('POST', '/api/v1/scan-setups', admin(mode), {
      orgId,
      name: `Screen ${source.id.slice(-6)}`,
      kind: 'display',
      deviceRole: 'customer',
      accepts: { templateIds: [templateId] },
      timeZone: 'UTC',
      watch: { scannerIds: [source.id] },
    });
  };
  it('Live refuses a customer screen below the plan, Test saves it', async () => {
    await setPlan('starter');
    await expectProblem(await setup(), 403, 'FEATURE_NOT_INCLUDED');
    const ok = await setup('test');
    expect(ok.status, await ok.clone().text()).toBe(201);
    await setPlan('standard');
    expect((await setup()).status).toBe(201);
  });
});

describe('Go live re-checks every waived key', () => {
  const ctx = () => createServiceContext(env, { clock });
  const cases: {
    key: string;
    role: string;
    settings: Record<string, unknown>;
    want?: string;
    surface?: string;
  }[] = [
    { key: 'scanning.display', role: 'customer', settings: {} },
    { key: 'scanning.desk', role: 'scan', settings: {}, surface: 'operator' },
    { key: 'scanning.rules', role: 'scan', settings: { direction: 'both' }, want: 'inout' },
    { key: 'scanning.rules', role: 'scan', settings: { hardLimit: true }, want: 'capacity' },
    { key: 'scanning.approvals', role: 'scan', settings: { approvals: 'desk' } },
    { key: 'scanning.selfCheckIn', role: 'kiosk', settings: {} },
    { key: 'scanning.kioskWalkIn', role: 'kiosk', settings: { entries: { walkIn: true } } },
  ];

  it.each(cases)(
    '$key ($want) is refused on a plan without it and passes on one with it',
    async (c) => {
      await setPlan('trial');
      const needs = liveNeeds(c.role, c.settings, c.surface);
      expect(needs.some((n) => n.key === c.key)).toBe(true);
      // A key its package has not added yet is not gated in Live either (E5, E15 add theirs).
      if (!ENTITLEMENT_KEYS.some((k) => k === c.key))
        return expect(await assertLiveFeatures(ctx(), orgId, needs)).toEqual([]);
      const err = await assertLiveFeatures(ctx(), orgId, needs).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toMatchObject({ code: 'FEATURE_NOT_INCLUDED' });
      await setPlan('enterprise');
      expect(await assertLiveFeatures(ctx(), orgId, needs)).toBeInstanceOf(Array);
    },
  );

  it('the mode route refuses a Test customer screen the Live plan lacks', async () => {
    await setPlan('starter');
    const { body } = await create({}, admin('test'));
    await run(env.DB, "UPDATE scanners SET device_role = 'customer' WHERE id = ?", [body.id]);
    const res = await consoleCall('POST', `/${body.id}/mode`, { mode: 'live' }, admin('test'));
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
  });
});
