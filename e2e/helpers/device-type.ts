import { expect, type Page } from '@playwright/test';
import { type Api, uid } from './api.ts';

export type DeviceType = 'scanner' | 'operator' | 'customer' | 'kiosk';
export const TYPE_NAME: Record<DeviceType, string> = {
  scanner: 'Scanner',
  operator: 'Operator',
  customer: 'Customer screen',
  kiosk: 'Kiosk',
};

/** Pass-only, no walk-in: a Kiosk that needs `scanning.selfCheckIn` and nothing above it. */
export const KIOSK_SETTINGS = {
  entries: { pass: true, findMe: false, code: false, walkIn: false, leaving: false },
  findMeKinds: [],
  direction: 'in',
  hours: null,
  staffedHours: null,
  idle: { warnS: 20, resetS: 45 },
  help: { unstaffedText: 'Ask someone at the desk.' },
  walkIn: null,
  kioskExitRole: 'desk',
  kioskOverrideRole: 'door',
  network: { cidrs: [] },
  signatureRetentionDays: null,
  presetId: null,
} as const;

export interface DeviceRow {
  id: string;
  name: string;
  configRevision: number;
  deviceRole: string;
  typeStatus?: { state: 'pending' | 'applied' | 'failed'; refusedOffline?: number };
  view?: { type: DeviceType; suspended?: { key: string; includedFrom: string | null } };
  allowedTypes?: { type: DeviceType; allowed: boolean; reason?: string; includedFrom?: string }[];
}

/** An org on a plan preset ('starter' is Admit One, 'standard' Season Pass), with a running session. */
export async function planSession(
  api: Api,
  preset: 'starter' | 'standard',
  session: Record<string, unknown> = {},
) {
  const slug = uid('t10').toLowerCase();
  const org = await api.send<{ id: string }>('POST', '/api/v1/orgs', {
    slug,
    name: `Type ${slug}`,
    addMe: true,
    preset,
  });
  return { orgId: org.id, ...(await openSession(api, org.id, session)) };
}

/** A scanning session in an existing org. */
export async function openSession(api: Api, orgId: string, session: Record<string, unknown> = {}) {
  const created = await api.send<{ id: string }>('POST', '/api/v1/scanning-sessions', {
    orgId,
    name: uid('Type switch'),
    timeZone: 'UTC',
    ...session,
  });
  return { sessionId: created.id, devices: `/api/v1/scanning-sessions/${created.id}/devices` };
}

/** Moves an org to a plan preset, keeping no overrides. */
export async function setPreset(api: Api, orgId: string, preset: string) {
  const current = await api.get<{ revision: number }>(
    `/api/v1/platform/orgs/${orgId}/entitlements`,
  );
  await api.send('PUT', `/api/v1/platform/orgs/${orgId}/entitlements`, {
    expectedRevision: current.revision,
    preset,
    overrides: {},
  });
}

export async function deviceRow(api: Api, sessionId: string, id: string): Promise<DeviceRow> {
  const session = await api.get<{ devices: DeviceRow[] }>(`/api/v1/scanning-sessions/${sessionId}`);
  const row = session.devices.find((d) => d.id === id);
  if (!row) throw new Error(`device ${id} is not in session ${sessionId}`);
  return row;
}

/** The API switch, for setup and for the checks the Console cannot show. */
export async function switchByApi(
  api: Api,
  sessionId: string,
  id: string,
  type: DeviceType,
  kiosk?: typeof KIOSK_SETTINGS,
) {
  const row = await deviceRow(api, sessionId, id);
  return api.send('POST', `/api/v1/scanning-sessions/${sessionId}/devices/${id}/type`, {
    type,
    revision: row.configRevision,
    ...(kiosk ? { kiosk } : {}),
  });
}

/**
 * The Console takes no kiosk settings, and a Kiosk needs some stored: one round trip through the API
 * stores them (they are kept when the device leaves Kiosk), so the Console can then pick Kiosk.
 */
export async function storeKioskSettings(api: Api, sessionId: string, id: string) {
  await switchByApi(api, sessionId, id, 'kiosk', KIOSK_SETTINGS);
  await switchByApi(api, sessionId, id, 'scanner');
}

export const sessionUrl = (orgId: string, sessionId: string) =>
  `/admin/o/${orgId}/scanning/sessions/${sessionId}`;

/** Ticks the named devices and walks the Change type wizard up to its Review step. */
export async function openReview(page: Page, names: string[], type: DeviceType) {
  for (const name of names)
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  await page.getByRole('button', { name: 'Change type', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Change type', exact: true });
  await dialog.getByRole('button', { name: new RegExp(`^${TYPE_NAME[type]}`) }).click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  return dialog;
}

/** One Console switch of one device, finished. */
export async function consoleSwitch(page: Page, name: string, type: DeviceType) {
  const dialog = await openReview(page, [name], type);
  await dialog.getByRole('button', { name: 'Change 1 device', exact: true }).click();
  await expect(dialog).toBeHidden();
}

export const card = (page: Page, name: string) =>
  page.getByTestId('session-device').filter({ hasText: name });
