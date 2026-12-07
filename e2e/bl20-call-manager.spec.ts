import { expect, test } from '@playwright/test';
import { recentAdminApi } from './helpers/api.ts';
import {
  deviceCall,
  grantFeatures,
  makeSession,
  makeStaffMember,
  pairedHandheld,
  signInAs,
} from './helpers/bl20.ts';
import { memberTemplate } from './helpers/kiosk.ts';
import { readSeed } from './helpers/seed.ts';

test('Call manager: raised by a door, claimed by a manager on another device, then cancelled', async ({
  browser,
}) => {
  const api = await recentAdminApi();
  const orgId = readSeed().org.id;
  const contexts: { close(): Promise<void> }[] = [];
  try {
    await grantFeatures(api, orgId, ['scanning.approvals']);
    const template = await memberTemplate(api, orgId);
    const session = await makeSession(api, orgId, [template.id]);
    const door = await makeStaffMember(api, orgId, 'door');
    const manager = await makeStaffMember(api, orgId, 'manager');

    const requester = await pairedHandheld(api, browser, session.id);
    contexts.push(requester.context);
    const responder = await pairedHandheld(api, browser, session.id);
    contexts.push(responder.context);
    await signInAs(requester.page, door);
    await signInAs(responder.page, manager);
    await requester.page.getByTestId('scan-start').click();
    await responder.page.getByTestId('scan-start').click();

    const button = requester.page.getByTestId('scan-call-manager');
    await expect(button).toHaveAttribute('data-status', 'idle');
    // Controlled clock: the button ignores taps for a second after a send.
    await requester.page.clock.install();
    await button.click();
    await expect(button).toHaveAttribute('data-status', 'waiting');

    const listed = await deviceCall<{ items: { id: string; version: number }[] }>(
      responder.page,
      'GET',
      '/help',
    );
    expect(listed.status).toBe(200);
    const [request] = listed.body.items;
    const claimed = await deviceCall(responder.page, 'POST', `/help/${request?.id}/claim`, {
      version: request?.version,
    });
    expect(claimed.status).toBe(200);
    await expect(button).toHaveAttribute('data-status', 'claimed');

    // The Call manager button itself cancels while a request is live, once the send guard ends.
    await requester.page.clock.fastForward(1_100);
    await button.click();
    await expect(button).toHaveAttribute('data-status', 'idle');
  } finally {
    for (const c of contexts) await c.close();
    await api.dispose();
  }
});
