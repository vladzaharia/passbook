import { beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { run } from '../../platform/db.ts';
import {
  createPreviewRouteFixture,
  type PreviewRouteFixture,
} from './routes-display-split-fixture.ts';

let fx: PreviewRouteFixture;

beforeEach(async () => {
  fx = await createPreviewRouteFixture();
});

const setPlan = (preset: string) =>
  run(fx.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, fx.orgId]);

describe('scanning.displayCustom on the screen preview', () => {
  it('Live refuses a plan without custom scan screens', async () => {
    await setPlan('standard');
    const res = await fx.preview(
      fx.query({ mode: 'live', passId: fx.live.id, role: 'door' }),
      fx.admin('live'),
    );
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
  });

  it('Test is waived on the same plan', async () => {
    await setPlan('standard');
    const res = await fx.preview(
      fx.query({ mode: 'test', passId: fx.sandbox.id, role: 'door' }),
      fx.admin('test'),
    );
    expect(res.status).toBe(200);
  });

  it('Live passes on a plan with them', async () => {
    await setPlan('business');
    const res = await fx.preview(
      fx.query({ mode: 'live', passId: fx.live.id, role: 'door' }),
      fx.admin('live'),
    );
    expect(res.status).toBe(200);
  });
});
