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
import { signInHolder } from './holder.ts';
import { issue } from './kiosk.ts';
import { d1 } from './platform-root.ts';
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
  const scanCode = d1<{ scan_code: string }>(
    `SELECT scan_code FROM passes WHERE id = '${badge.passId}'`,
  )[0]?.scan_code;
  if (!scanCode) throw new Error('the badge pass has no scan code');
  return { ...badge, scanCode, pin };
}

/**
 * A member pass read twice at a kiosk whose session setting `checkIn.mode` is `single`: the second read is refused as already done and the screen says to see the desk.
 * The kiosk ignores the same code for 5 s after an accepted read, so the second read sends the pass's scan code
 * instead of the member id: another code for the same pass, with no wait.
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
  const pass = await issue(api, orgId, template, { holder, memberId }, undefined, null);
  const scanCode = d1<{ scan_code: string }>(
    `SELECT scan_code FROM passes WHERE id = '${pass.id}'`,
  )[0]?.scan_code;
  if (!scanCode) throw new Error('the member pass has no scan code');
  await hardwareCode(page, memberId);
  await page.getByTestId('kiosk-done').click();
  await hardwareCode(page, scanCode);
  return memberId;
}
