import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { issueHandoff } from './handoff.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

export { ORIGIN };

export interface HandoffKit {
  kit: ScanKit;
  app: ReturnType<typeof createApp>;
  templateId: string;
}

export async function setupHandoffKit(): Promise<HandoffKit> {
  const kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  const templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  return { kit, app, templateId };
}

export const sendScan = (
  h: HandoffKit,
  method: string,
  path: string,
  headers: Record<string, string>,
) => Promise.resolve(h.app.request(`${ORIGIN}/api/v1/scan${path}`, { method, headers }, h.kit.env));

/** The phone's own request: the page's self-posting form. */
export const openLink = (h: HandoffKit, token: string) =>
  Promise.resolve(
    h.app.request(
      `${ORIGIN}/h/${token}`,
      { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } },
      h.kit.env,
    ),
  );

/** What a link checker or preview does: a GET, or a HEAD. */
export const viewLink = (h: HandoffKit, token: string, method = 'GET') =>
  Promise.resolve(h.app.request(`${ORIGIN}/h/${token}`, { method }, h.kit.env));

/** A kiosk, a pass of the same org and mode, and an issued handoff. */
export async function issued(h: HandoffKit, over: { holderEmail?: string } = {}) {
  const kiosk = await pairKiosk(h.kit, h.templateId);
  const pass = await h.kit.scanPass(
    h.templateId,
    {},
    { holderEmail: over.holderEmail ?? 'anna@example.com' },
  );
  const handoff = await issueHandoff(h.kit.ctx, {
    orgId: h.kit.org.id,
    mode: 'live',
    passId: pass.id,
    scannerId: kiosk.id,
  });
  return { kiosk, pass, handoff };
}

export const handoffRow = (db: D1Database, id: string) =>
  first<{
    token_hash: string;
    opened_at: number | null;
    revoked_at: number | null;
    expires_at: number;
  }>(db, 'SELECT * FROM scan_kiosk_handoffs WHERE id = ?', [id]);

export const setHandoff = (db: D1Database, id: string, set: string, params: (number | null)[]) =>
  run(db, `UPDATE scan_kiosk_handoffs SET ${set} WHERE id = ?`, [...params, id]);
