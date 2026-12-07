import { type Browser, expect, type Page } from '@playwright/test';
import { type Api, GENERIC_BLUEPRINT, uid } from './api.ts';
import { pairScanner } from './pair.ts';
import { publishTemplateVersion } from './releases.ts';

type Release = Awaited<ReturnType<typeof publishTemplateVersion>>;
export type Manifest = {
  bindings: { to?: { barcode?: unknown; prop?: string }; value?: unknown }[];
  inputs: { required?: string[]; properties: Record<string, unknown> };
  scan: {
    roles?: Record<string, string>;
    actions?: Record<string, unknown>[];
    rolling?: { interval: number };
  };
};

const EMAIL_INPUT = { type: 'string', 'x-label': 'Email', maxLength: 120 };

/** Clones a blueprint, edits its manifest, saves and publishes the version. */
export async function cloneEdited(
  api: Api,
  orgId: string,
  blueprint: string,
  name: string,
  edit: (manifest: Manifest) => void,
  mode: 'live' | 'test' = 'live',
) {
  const template = await api.send(
    'POST',
    `/api/v1/templates/${encodeURIComponent(blueprint)}/clone`,
    { orgId, name },
  );
  const initial = template.versions[0]?.version;
  if (!initial) throw new Error(`Template ${template.id} has no initial version`);
  const detail = await api.get(`/api/v1/templates/${template.id}/versions/${initial}`);
  const manifest = structuredClone(detail.manifest) as Manifest;
  edit(manifest);
  const saved = await api.send('POST', `/api/v1/templates/${template.id}/versions`, {
    manifest,
    passJson: detail.passJson,
    assets: detail.assets.map((a: { name: string; sha1: string }) => ({
      name: a.name,
      sha1: a.sha1,
    })),
  });
  if (!saved.saved || !saved.version)
    throw new Error(`Template ${template.id} not saved: ${JSON.stringify(saved.report)}`);
  const release = await publishTemplateVersion(api, orgId, template.id, saved.version, mode);
  return { id: template.id as string, release };
}

/** The generic blueprint with a barcode on the member ID and an optional email input (a lookup key). */
export function memberTemplate(
  api: Api,
  orgId: string,
  name = uid('Kiosk member'),
  mode: 'live' | 'test' = 'live',
) {
  return cloneEdited(
    api,
    orgId,
    GENERIC_BLUEPRINT,
    name,
    (m) => {
      for (const b of m.bindings)
        if (b.to?.barcode !== undefined && b.to.prop === 'message') b.value = '{{memberId}}';
      m.inputs.properties.email = EMAIL_INPUT;
    },
    mode,
  );
}

/** The guest blueprint: a guest code in its own unbound `guestCode` input, only the name required, an optional email. */
export function guestTemplate(api: Api, orgId: string, name = uid('Kiosk guest')) {
  return cloneEdited(api, orgId, 'baked:starter-guest-pass', name, (m) => {
    m.inputs.required = ['memberName'];
    m.inputs.properties.email = EMAIL_INPUT;
    m.inputs.properties.guestCode = { type: 'string', 'x-label': 'Guest code' };
    m.scan.roles = { ...(m.scan.roles ?? {}), guestCode: 'guestCode' };
  });
}

/** A pass through the API with exactly these input fields. */
export async function issue(
  api: Api,
  orgId: string,
  template: { id: string; release: Release },
  input: Record<string, unknown>,
  email?: string,
  mode: 'live' | 'test' = 'live',
  rules: { mode: string } | null = { mode: 'in_out' },
) {
  const pass = await api.send(
    'POST',
    '/api/v1/passes',
    {
      orgId,
      templateId: template.id,
      templateVersion: template.release.version,
      releaseId: template.release.id,
      releaseGeneration: template.release.generation,
      mode,
      input,
      ...(email ? { holderEmail: email } : {}),
    },
    { 'Idempotency-Key': uid('idem'), 'x-passbook-mode': mode },
  );
  if (rules)
    await api.send(
      'PUT',
      `/api/v1/passes/${pass.id}/check-in`,
      { rules },
      { 'x-passbook-mode': mode },
    );
  return pass as { id: string };
}

export const entries = (on: Partial<Record<string, boolean>> = {}) => ({
  pass: true,
  findMe: true,
  code: true,
  walkIn: false,
  leaving: true,
  ...on,
});

export interface KioskOptions {
  entries?: ReturnType<typeof entries>;
  walkIn?: Record<string, unknown> | null;
  direction?: 'in' | 'out' | 'both';
  findMeKinds?: string[];
  /** Session settings on top of staff sign-in, such as `checkIn: { mode: 'single' }`. */
  settings?: Record<string, unknown>;
  /** What the session admits in place of the templates, such as an event. */
  accepts?: Record<string, unknown>;
}

/** A session accepting these templates and a kiosk device in it; returns the pairing code. */
export async function makeKiosk(
  api: Api,
  orgId: string,
  templateIds: string[],
  options: KioskOptions = {},
) {
  const session = await api.send('POST', '/api/v1/scanning-sessions', {
    orgId,
    name: uid('Kiosk session'),
    timeZone: 'UTC',
    accepts: options.accepts ?? { templateIds },
    settings: { staffSignIn: true, ...options.settings },
  });
  const device = await api.send('POST', `/api/v1/scanning-sessions/${session.id}/devices`, {
    deviceRole: 'kiosk',
    name: uid('Kiosk'),
    kiosk: {
      entries: options.entries ?? entries(),
      findMeKinds: options.findMeKinds ?? ['email'],
      direction: options.direction ?? 'in',
      hours: null,
      staffedHours: null,
      idle: { warnS: 20, resetS: 60 },
      help: { unstaffedText: 'Please see the front desk.' },
      walkIn: options.walkIn ?? null,
      kioskExitRole: 'desk',
      kioskOverrideRole: 'door',
      network: { cidrs: [] },
      signatureRetentionDays: null,
      presetId: null,
    },
  });
  return { session, device, code: device.pairing.code as string };
}

/** A desk staff member and its PIN. */
export async function makeStaff(api: Api, orgId: string) {
  const made = await api.send('POST', '/api/v1/scan-staff', {
    orgId,
    name: uid('Kiosk desk'),
    role: 'desk',
  });
  return { pin: made.pin as string, id: made.staff.id as string };
}

/** A published agreement (acceptance by checkbox) and a notifying host. */
export async function makeAgreement(api: Api, orgId: string, kind: 'agreement' | 'waiver') {
  const title = uid(kind === 'waiver' ? 'Waiver' : 'Visitor terms');
  const created = await api.send('POST', `/api/v1/scan-agreements?orgId=${orgId}`, {
    kind,
    title,
  });
  await api.send('POST', `/api/v1/scan-agreements/${created.id}/versions`, {
    title,
    body: 'Keep to the marked areas.\nSign out when you leave.',
  });
  await api.send('POST', `/api/v1/scan-agreements/${created.id}/versions/1/publish`, {});
  return { id: created.id as string, title };
}

export async function makeHost(api: Api, orgId: string, displayName: string) {
  const host = await api.send('POST', `/api/v1/scan-hosts?orgId=${orgId}`, {
    displayName,
    email: `${uid('host')}@example.test`,
    notify: false,
  });
  return host as { id: string };
}

/** A paired kiosk page on a tablet-size viewport. */
export async function pairedKiosk(browser: Browser, code: string, opts?: { camera?: boolean }) {
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1024, height: 768 },
  });
  // Without a camera the Lobby has no way to read a wallet or print, so Accepted here and How to scan stay off.
  if (opts?.camera)
    await context.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        canvas.getContext('2d')?.fillRect(0, 0, 640, 480);
        return canvas.captureStream(5);
      };
    });
  const page = await context.newPage();
  await pairScanner(page, code);
  await expect(page.getByTestId('kiosk-root')).toBeVisible();
  return { context, page };
}

export const action = (page: Page, name: 'findMe' | 'code' | 'walkIn' | 'leaving' | 'help') =>
  page.locator(`button.kiosk-action[data-action="${name}"]`);

/** Presses digits on the PIN pad. */
export async function keys(page: Page, digits: string) {
  for (const digit of digits) await page.getByRole('button', { name: digit, exact: true }).click();
}

/** Presses and holds the hidden corner until the PIN pad shows, then lets go and enters the PIN. */
export async function openStaff(page: Page, pin: string) {
  await holdHotspot(page);
  await keys(page, pin);
  await expect(page.getByTestId('kiosk-staff-menu')).toBeVisible();
}

/** A real press: the pad opens on the app's own hold timer, and the press ends after it shows. */
export async function holdHotspot(page: Page) {
  const box = await page.getByTestId('kiosk-staff-hotspot').boundingBox();
  if (!box) throw new Error('the staff hotspot has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId('kiosk-staff-pin')).toBeVisible();
  await page.mouse.up();
}
