import { beforeAll, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { createPassRow } from './create.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { updatePass } from './service.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

const make = (mode: 'live' | 'test' = 'live') =>
  createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Monthly cap' },
    source: 'manual',
    mode,
    actor: { type: 'system', id: null },
    execution: { kind: 'system' },
  });

const refused = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; status?: number }) => ({ code: e.code, status: e.status }),
  );

describe('passes issued per month', () => {
  it('refuses the pass past the cap and allows it from the next month in the org zone', async () => {
    await run(
      kit.env.DB,
      `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, 1)
       ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
      [`org:${kit.org.id}`, JSON.stringify('America/Los_Angeles')],
    );
    clearSettingsCache(kit.env.DB);
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuedPerMonth', 2);
    // 21:00 on Nov 30 in Los Angeles is already December in UTC.
    kit.clock.set(Date.UTC(2026, 11, 1, 5, 0, 0));
    await syncOrgUsage(kit.ctx, kit.org.id);
    expect(await refused(make())).toBeNull();
    expect(await refused(make())).toBeNull();
    expect(await refused(make())).toEqual({ code: 'FEATURE_LIMIT_REACHED', status: 403 });
    // A test pass is not metered.
    expect(await refused(make('test'))).toBeNull();
    // 01:00 on Dec 1 in Los Angeles.
    kit.clock.set(Date.UTC(2026, 11, 1, 9, 0, 0));
    await syncOrgUsage(kit.ctx, kit.org.id);
    expect(await refused(make())).toBeNull();
  });

  it('has no cap on a plan that carries none', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuedPerMonth', null);
    expect(await refused(make())).toBeNull();
  });
});

describe('issue pause', () => {
  it('refuses a new pass with OVERAGE_CAP_REACHED while existing passes keep updating', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuedPerMonth', null);
    const pass = await make();
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuePaused', 1);
    expect(await refused(make())).toEqual({ code: 'OVERAGE_CAP_REACHED', status: 403 });
    expect(await refused(make('test'))).toBeNull();
    // The refused create leaves no signed artifact behind.
    const objects = async () => (await kit.env.BUCKET.list({ prefix: 'passes/' })).objects.length;
    const stored = await objects();
    expect(await refused(make())).toEqual({ code: 'OVERAGE_CAP_REACHED', status: 403 });
    expect(await objects()).toBe(stored);
    // An identity move's replacement is not a new issue.
    expect(
      await refused(
        createPassRow(jobCtxOf(kit), {
          orgId: kit.org.id,
          templateId: kit.template.id,
          templateVersion: kit.template.version,
          input: { memberName: 'Moved' },
          source: 'manual',
          mode: 'live',
          actor: { type: 'system', id: null },
          execution: { kind: 'system' },
          replacement: true,
        }),
      ),
    ).toBeNull();
    const admin = { type: 'user', id: 'admin-1' } as const;
    expect(
      await refused(
        updatePass(
          jobCtxOf(kit),
          admin,
          pass.id,
          { input: { memberName: 'Renamed' } },
          { scope: kit.org.id },
        ),
      ),
    ).toBeNull();
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuePaused', 0);
    expect(await refused(make())).toBeNull();
  });

  it('names the feature, not the pause, for a create the pause does not gate', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuedPerMonth', null);
    await setLimit(kit.env.DB, kit.org.id, 'passes.issuePaused', 1);
    await run(
      kit.env.DB,
      "INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'templates.stylesBlocked', '[\"generic\"]', 1)",
      [kit.org.id],
    );
    try {
      expect(await refused(make())).toEqual({ code: 'OVERAGE_CAP_REACHED', status: 403 });
      expect(
        await refused(
          createPassRow(jobCtxOf(kit), {
            orgId: kit.org.id,
            templateId: kit.template.id,
            templateVersion: kit.template.version,
            input: { memberName: 'Moved' },
            source: 'manual',
            mode: 'live',
            actor: { type: 'system', id: null },
            execution: { kind: 'system' },
            replacement: true,
          }),
        ),
      ).toEqual({ code: 'FEATURE_NOT_INCLUDED', status: 403 });
    } finally {
      await setLimit(kit.env.DB, kit.org.id, 'passes.issuePaused', 0);
      await run(
        kit.env.DB,
        "DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = 'templates.stylesBlocked'",
        [kit.org.id],
      );
    }
  });
});
