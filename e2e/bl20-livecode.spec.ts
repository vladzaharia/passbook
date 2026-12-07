import { expect, test } from '@playwright/test';
import { createPass, recentAdminApi, uid } from './helpers/api.ts';
import {
  deviceCall,
  doorTemplate,
  grantFeatures,
  makeSession,
  makeStaffMember,
  pairedHandheld,
  scanCodeOf,
  signInAs,
  uuidv7,
  walletBarcode,
} from './helpers/bl20.ts';
import { readSeed } from './helpers/seed.ts';

test('a holder LiveCode admits at the door and the static code of the same pass is refused', async ({
  browser,
}) => {
  const api = await recentAdminApi();
  const orgId = readSeed().org.id;
  await grantFeatures(api, orgId, ['passes.rolling']);
  const template = await doorTemplate(api, orgId, { rolling: 300, actions: 'check_in' });
  const pass = await createPass(api, orgId, {
    templateId: template.id,
    release: template.release,
    holder: uid('Live Holder'),
  });
  const session = await makeSession(api, orgId, [template.id], 'auto');
  const door = await makeStaffMember(api, orgId, 'door');
  const { context, page } = await pairedHandheld(api, browser, session.id);
  try {
    await signInAs(page, door);
    const passId = pass.id as string;
    const staticCode = await scanCodeOf(api, passId);
    const enabled = await api.send('POST', `/api/v1/passes/${passId}/rolling`, {});
    expect(enabled.ok).toBe(true);

    const code = await walletBarcode(api, passId);
    expect(code).toMatch(/^PBR1A/);
    expect(code).not.toBe(staticCode);

    const admit = (input: string) =>
      deviceCall<{ kind?: string; reason?: string }>(page, 'POST', '/actions', {
        idempotencyKey: uuidv7(),
        input: { code: input, method: 'camera' },
        clientTs: 0,
        actionId: 'auto',
      });
    const live = await admit(code);
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(live.body.kind).toBe('ok');

    const old = await admit(staticCode);
    expect(old.status, JSON.stringify(old.body)).toBe(200);
    expect(old.body).toMatchObject({ kind: 'refused', reason: 'rolling_static' });
  } finally {
    await context.close();
    await api.dispose();
  }
});
