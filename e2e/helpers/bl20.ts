import { type Browser, expect, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { type Api, BASE, GENERIC_BLUEPRINT, uid } from './api.ts';
import { linkBadge, myBadge, setPin, setupPath, typeCode } from './badge-setup.ts';
import { signInHolder } from './holder.ts';
import { cloneEdited } from './kiosk.ts';
import { pairScanner } from './pair.ts';

/** A scanning session accepting these templates, with staff sign-in on. */
export async function makeSession(
  api: Api,
  orgId: string,
  templateIds: string[],
  flow: 'choose' | 'auto' = 'choose',
) {
  const session = await api.send('POST', '/api/v1/scanning-sessions', {
    orgId,
    name: uid('BL20 session'),
    timeZone: 'UTC',
    accepts: { templateIds },
    settings: { staffSignIn: true, flow, reader: 'barcode' },
  });
  return session as { id: string };
}

/** Turns features on for the org as overrides, keeping its preset and the overrides it has. */
export async function grantFeatures(api: Api, orgId: string, keys: string[]) {
  const path = `/api/v1/platform/orgs/${orgId}/entitlements`;
  const current = await api.get<{
    preset: string;
    revision: number;
    items: { key: string; value: unknown; source: string }[];
  }>(path);
  const overrides: Record<string, { value: unknown }> = {};
  for (const item of current.items)
    if (item.source === 'override') overrides[item.key] = { value: item.value };
  // A flag's value is 0 or 1.
  for (const key of keys) overrides[key] = { value: 1 };
  await api.send('PUT', path, {
    expectedRevision: current.revision,
    preset: current.preset,
    overrides,
  });
}

/** A handheld scanner device in the session, paired in a fresh phone-size browser context. */
export async function pairedHandheld(api: Api, browser: Browser, sessionId: string) {
  const device = await api.send('POST', `/api/v1/scanning-sessions/${sessionId}/devices`, {
    name: uid('BL20 phone'),
  });
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.assign(window, { PassBookNative: { onmessage: null, postMessage() {} } });
  });
  await pairScanner(page, device.pairing.code);
  // Join returns before the device cookie is set; a direct device call needs the session to answer.
  await expect
    .poll(() => page.evaluate(async () => (await fetch('/api/v1/scan/session')).status))
    .toBe(200);
  return { context, page };
}

/** A staff member and its PIN. */
export async function makeStaffMember(api: Api, orgId: string, role: 'door' | 'desk' | 'manager') {
  const name = uid(`BL20 ${role}`);
  const made = await api.send('POST', '/api/v1/scan-staff', { orgId, name, role });
  return { name, pin: made.pin as string, id: made.staff.id as string };
}

/** Signs a staff member in by name and PIN (the PIN alone is off in an org with many staff) and waits for the scanning screen. */
export async function signInAs(page: Page, staff: { name: string; pin: string }) {
  // With badge sign-in on, the boot sheet offers the badge or the name and PIN first.
  const pinRow = page.getByTestId('scan-badge-pin-row');
  const pick = page.getByRole('button', { name: 'Not you? Pick your name' });
  await expect(pinRow.or(pick)).toBeVisible();
  if (await pinRow.isVisible()) await pinRow.click();
  await page.getByRole('button', { name: 'Not you? Pick your name' }).click();
  await page.getByRole('combobox', { name: 'Staff member' }).click();
  await page.getByRole('option', { name: staff.name }).click();
  await page.getByLabel('PIN').fill(staff.pin);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('scan-start')).toBeVisible();
}

/** A request the paired device would make: same origin, device cookie, CSRF header from the session. */
export async function deviceCall<T = Record<string, unknown>>(
  page: Page,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const session = await (
        await fetch('/api/v1/scan/session', { credentials: 'same-origin' })
      ).json();
      const res = await fetch(`/api/v1/scan${path}`, {
        method,
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': (session as { csrfToken?: string }).csrfToken ?? '',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as never };
    },
    { method, path, body },
  );
}

/** A UUIDv7 for an idempotency key. */
export function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The generic blueprint with the scan code in the barcode and a Set tier action that needs a manager. */
export function doorTemplate(
  api: Api,
  orgId: string,
  options: { rolling?: number; actions?: 'tier' | 'check_in' } = {},
) {
  return cloneEdited(api, orgId, GENERIC_BLUEPRINT, uid('BL20 door'), (m) => {
    for (const b of m.bindings)
      if (b.to?.barcode !== undefined && b.to.prop === 'message') b.value = '{{pass.scanCode}}';
    m.inputs.properties.tier = {
      type: 'string',
      'x-label': 'Tier',
      maxLength: 20,
      'x-scan': 'door',
    };
    m.scan = {
      ...m.scan,
      actions:
        options.actions === 'check_in'
          ? [{ id: 'check_in', label: 'Check in', kind: 'check_in', minRole: 'door' }]
          : [{ id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' }],
      ...(options.rolling ? { rolling: { interval: options.rolling } } : {}),
    };
  });
}

/** The scan code the pass carries: its barcode message in the pass file (the column holds only a digest). Read before rolling is enabled. */
export function scanCodeOf(api: Api, passId: string): Promise<string> {
  return walletBarcode(api, passId);
}

/** A manager's badge, linked and onboarded: the holder signs in, enters the setup code and sets a PIN. */
export async function onboardedBadge(api: Api, browser: Browser, orgId: string, pin: string) {
  const badge = await linkBadge(api, orgId, 'live', 'manager');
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
  return { ...badge, code: await scanCodeOf(api, badge.passId) };
}

/** The barcode message of the pass a phone would add to Wallet now: the pass file from the holder's link. */
export async function walletBarcode(admin: Api, passId: string): Promise<string> {
  const link = await admin.send<{ downloadUrl: string }>(
    'POST',
    `/api/v1/passes/${passId}/rotate-link`,
  );
  const res = await admin.ctx.post(link.downloadUrl, { headers: { origin: new URL(BASE).origin } });
  if (!res.ok()) throw new Error(`POST ${link.downloadUrl} -> ${res.status()}`);
  const files = unzipSync(new Uint8Array(await res.body()));
  const file = files['pass.json'];
  if (!file) throw new Error('the pass file has no pass.json');
  const pass = JSON.parse(new TextDecoder().decode(file)) as { barcodes?: { message: string }[] };
  const message = pass.barcodes?.[0]?.message;
  if (!message) throw new Error('the pass has no barcode');
  return message;
}
