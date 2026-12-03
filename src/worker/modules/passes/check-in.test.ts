import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { PassCheckInSchema } from '../../../shared/contracts/check-in.ts';
import { createApp } from '../../app.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { grantKitMembership } from './apple-release-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

const ORIGIN = 'https://wallet.test';
let kit: ScanKit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let template: string;
beforeAll(async () => {
  kit = await setupScanKit();
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  template = await kit.scanTemplate('Dated check-in', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    window: { from: 'startsAt', until: 'endsAt' },
  });
});
const put = (id: string, rules: unknown, headers = auth.admin()) =>
  app.request(
    `${ORIGIN}/api/v1/passes/${id}/check-in`,
    {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ rules }),
    },
    kit.env,
  );
async function dated() {
  const from = kit.clock.now();
  return kit.scanPass(template, {
    startsAt: new Date(from).toISOString(),
    endsAt: new Date(from + 3_600_000).toISOString(),
  });
}

describe('pass check-in configuration', () => {
  it('validates inherited windows before saving and permits explicitly clearing an end', async () => {
    const pass = await dated();
    const invalid = await put(pass.id, { validFrom: kit.clock.now() + 7_200_000 });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ code: 'SCAN_WINDOW_INVALID' });
    const response = await put(pass.id, { mode: 'in_out', validUntil: null });
    expect(response.status).toBe(200);
    const settings = PassCheckInSchema.parse(await response.json());
    expect(settings.effective).toMatchObject({
      mode: 'in_out',
      validFrom: kit.clock.now(),
      validUntil: null,
    });
  });

  it('hides a foreign pass as missing but keeps 403 for a reader without operate', async () => {
    const pass = await dated();
    const reader = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: reader.id });
    await grantKitMembership(kit, kit.org.id, reader.id, ['read_only']);
    const headers = { ...session.headers, origin: ORIGIN };
    await expectProblem(await put(pass.id, {}, headers), 403, 'FORBIDDEN');
    const stranger = await makeSession(kit.fx, { userId: (await makeUser(kit.fx)).id });
    await expectProblem(
      await put(pass.id, {}, { ...stranger.headers, origin: ORIGIN }),
      404,
      'PASS_NOT_FOUND',
    );
    expect((await put(pass.id, {})).status).toBe(200);
  });

  it('enforces membership, organization and mode for policy writes', async () => {
    const pass = await dated();
    await expectProblem(await put(pass.id, { mode: 'single' }, auth.user()), 404, 'PASS_NOT_FOUND');
    const other = await makeOrg(kit.fx);
    const key = await auth.apiKey({ orgId: other.id, scopes: ['passes:write'] });
    await expectProblem(await put(pass.id, {}, key), 404, 'PASS_NOT_FOUND');
    await expectProblem(await put(pass.id, {}, auth.admin({ mode: 'test' })), 409, 'MODE_MISMATCH');
    await expectProblem(
      await put(pass.id, { eventId: 'missing-event' }),
      404,
      'SCAN_EVENT_NOT_FOUND',
    );
  });
});
