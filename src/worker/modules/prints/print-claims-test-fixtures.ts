import { expect } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { seedBundlePrincipal } from '../bundles/test-auth-fixtures.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { CLAIM_DESIGN_ID } from './print-claims-design-fixtures.ts';

export const API = `${ORIGIN}/api/v1`;
export const BLOCK = { schema: 1, size: 'cr80', barcode: 'qr', design: CLAIM_DESIGN_ID };
const json = { 'content-type': 'application/json' };

export const setPlatform = async (kit: ScanKit, key: string, value: boolean) => {
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', ?, ?, 'test', 1)",
    [key, String(value)],
  );
  clearSettingsCache(kit.env.DB);
};

export interface ClaimKit {
  kit: ScanKit;
  app: ReturnType<typeof createApp>;
  headers: Record<string, string>;
  admin: (method: string, path: string, body?: unknown) => Response | Promise<Response>;
  /** A public caller: no credentials, its own address so a test's limit is its own. */
  claim: (
    code: string,
    ip?: string,
    extra?: Record<string, string>,
  ) => Response | Promise<Response>;
  get: (href: string, method?: string) => Response | Promise<Response>;
  printed: (
    paper?: Record<string, unknown>,
    holderEmail?: string,
  ) => Promise<{
    pass: Awaited<ReturnType<ScanKit['scanPass']>>;
    print: { id: string; code: string };
  }>;
}

export async function claimKit(claimsOn = true): Promise<ClaimKit> {
  const kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  const headers = fake.admin();
  await seedBundlePrincipal(kit, fake, headers);
  await setPlatform(kit, 'print.enabled', true);
  await setPlatform(kit, 'print.claims.enabled', claimsOn);
  let seq = 0;
  const admin: ClaimKit['admin'] = (method, path, body) =>
    app.request(
      `${API}${path}`,
      {
        method,
        headers: { ...headers, ...json },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      kit.env,
    );
  const claim: ClaimKit['claim'] = (code, ip = `198.51.${seq++ % 250}.1`, extra = {}) =>
    app.request(
      `${API}/public/print-claims`,
      {
        method: 'POST',
        headers: { ...json, origin: ORIGIN, 'cf-connecting-ip': ip, ...extra },
        body: JSON.stringify({ code }),
      },
      kit.env,
    );
  const get: ClaimKit['get'] = (href, method = 'GET') =>
    app.request(
      `${ORIGIN}${href}`,
      { method, headers: { 'cf-connecting-ip': `198.52.${seq++ % 250}.1` } },
      kit.env,
    );
  const printed: ClaimKit['printed'] = async (paper = { ...BLOCK, add: true }, holderEmail) => {
    const tpl = await kit.scanTemplate(
      `Claims ${seq++}`,
      { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
      { paper },
    );
    const pass = await kit.scanPass(tpl, {}, holderEmail ? { holderEmail } : {});
    expect(
      (await admin('PUT', `/passes/${pass.id}/channels`, { channels: { paper: 'on' } })).status,
    ).toBe(200);
    const res = await admin('POST', `/passes/${pass.id}/prints`);
    expect(res.status).toBeLessThan(300);
    return { pass, print: (await res.json()) as { id: string; code: string } };
  };
  return { kit, app, headers, admin, claim, get, printed };
}

export const claimedAt = (kit: ScanKit, printId: string) =>
  first<{ claimed_at: number | null }>(
    kit.env.DB,
    'SELECT claimed_at FROM pass_prints WHERE id = ?',
    [printId],
  );

export const refusal = async (res: Response) => {
  expect(res.status).toBe(404);
  return (await res.text()).replace(/"requestId":"[^"]*"/, '');
};
