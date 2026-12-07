import { type Browser, expect, type Page } from '@playwright/test';
import { type Api, uid } from './api.ts';
import {
  type LinkedBadge,
  linkBadge,
  myBadge,
  setPin,
  setupPath,
  typeCode,
} from './badge-setup.ts';
import { walletBarcode } from './bl20.ts';
import { signInHolder } from './holder.ts';
import { issue } from './kiosk.ts';
import { hardwareCode } from './scan-input.ts';

export interface PinnedBadge extends LinkedBadge {
  /** What a reader sends for the badge pass. */
  scanCode: string;
  pin: string;
}

/** A staff badge whose holder has set the personal PIN in the portal, as a person does it. */
export async function pinnedBadge(
  browser: Browser,
  api: Api,
  orgId: string,
  staffRole: 'door' | 'manager',
  pin: string,
): Promise<PinnedBadge> {
  const badge = await linkBadge(api, orgId, 'live', staffRole, uid('BDG').toUpperCase());
  const holder = await browser.newContext();
  try {
    const portal = await holder.newPage();
    await signInHolder(portal, badge.email);
    await portal.goto(setupPath(badge.badgeId));
    await typeCode(portal, badge.setupCode);
    await portal.getByRole('button', { name: 'Next' }).click();
    await setPin(portal, pin);
    await expect.poll(async () => (await myBadge(portal, badge.badgeId))?.pinSet).toBe(true);
  } finally {
    await holder.close();
  }
  const scanCode = await walletBarcode(api, badge.passId);
  return { ...badge, scanCode, pin };
}

/**
 * Issues a member pass with no pass-level entry rule and reads it twice at the kiosk: the first read
 * is accepted and dismissed, the second (its scan code, since the kiosk ignores the same code for 5 s)
 * is refused by the action's own once-only repeat, which Admit anyway can lift. Returns the member id.
 */
export async function refuseAtDesk(
  page: Page,
  api: Api,
  orgId: string,
  template: Parameters<typeof issue>[2],
  holder: string,
) {
  const memberId = uid('REF').toUpperCase();
  // No pass-level entry rule: the action's own once-only repeat refuses the second read, and that refusal can be lifted.
  const pass = await issue(api, orgId, template, { holder, memberId }, undefined, 'live', null);
  const scanCode = await walletBarcode(api, pass.id);
  await hardwareCode(page, memberId);
  await page.getByTestId('kiosk-done').click();
  await hardwareCode(page, scanCode);
  return memberId;
}
