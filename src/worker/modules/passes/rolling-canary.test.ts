import { unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  deviceToken,
  linkToken,
  makeSession,
  makeUser,
  rememberAuthToken,
} from '../../../../test/helpers/index.ts';
import { parseRollingCode } from '../../../shared/rolling-code.ts';
import { createApp } from '../../app.ts';
import { all } from '../../platform/db.ts';
import { buildOpenApiDocument } from '../../platform/openapi-document.ts';
import { EXPORT_ENTITIES, exportPage } from '../org-lifecycle/repo-export.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import type { Pass } from './repo.ts';
import { googleRollingKey, mintRolling } from './rolling-emit.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { setupTenantTestAuth } from './tenant-test-fixtures.ts';
import { currentPassBytes } from './timed-variant.ts';

const ORIGIN = 'https://wallet.test';
const TYPE = 'pass.im.plrs.wallet';
const docs = import.meta.glob(
  ['../../../../docs/api/reference/*.json', '../../__snapshots__/app-routes.txt'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let api: Record<string, string>;
let holder: Record<string, string>;
let pass: Pass;
/** The Google handle and key, and the TOTP slice of the Apple code. */
let keys: string[];
/** The keys and the static scan code. */
let secrets: string[];
/** What a device must never get: the rolling code it does get carries the handle by design. */
let offDevice: string[];

const get = (path: string, headers: Record<string, string> = {}) =>
  Promise.resolve(app.request(`${ORIGIN}${path}`, { headers }, kit.env));

/** Every text inside a .pkpass or .pkpasses, nested archives opened. */
function zipText(bytes: Uint8Array): string {
  return Object.entries(unzipSync(bytes))
    .map(([name, b]) => (/\.pkpass$/.test(name) ? zipText(b) : new TextDecoder().decode(b)))
    .join('\n');
}

const expectClean = (where: string, text: string, among = secrets) => {
  for (const s of among) expect(text, where).not.toContain(s);
};

beforeAll(async () => {
  kit = await setupScanKit();
  const auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  api = await auth.apiKey({ orgId: kit.org.id });
  const user = await makeUser(kit.fx);
  holder = { ...(await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' })).headers };
  const templateId = await kit.scanTemplate('Canary', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  pass = await rememberAuthToken(
    kit.env,
    await kit.scanPass(templateId, {}, { holderEmail: user.primaryEmail }),
  );
  await startRolling(kit, pass);
  const g = await googleRollingKey(kit.ctx, pass);
  const m = await mintRolling(kit.ctx, pass, 'A');
  if (!g || !m) throw new Error('pass does not roll');
  keys = [g.handle, g.keyHex, m.value.slice(5, 31)];
  secrets = [m.scanCode, ...keys];
  offDevice = [m.scanCode, g.keyHex];
});

describe('rolling canary (F7): the static code and key material never leave', () => {
  // The org DTOs show the org its own pass.json; the holder DTOs drop the static code in BL19-S1.
  it('keeps the keys out of the org and holder DTOs', async () => {
    for (const path of [
      `/api/v1/passes?orgId=${kit.org.id}`,
      `/api/v1/passes/${pass.id}`,
      '/api/v1/me/passes',
      `/api/v1/me/passes/${pass.id}`,
    ]) {
      const res = await get(path, path.includes('/me/') ? holder : api);
      expect(res.status, path).toBe(200);
      expectClean(path, await res.text(), keys);
    }
  });

  // BL19-S2: the live code routes hand out a drawing and two durations, never the static code or a key.
  it('keeps the static code and keys out of the live code routes, body and headers', async () => {
    for (const path of [
      `/p/${await linkToken(kit.env, pass)}/code`,
      `/api/v1/me/passes/${pass.id}/code`,
    ]) {
      const res = await get(path, path.includes('/me/') ? holder : {});
      expect(res.status, path).toBe(200);
      expectClean(path, [...res.headers].join('\n') + (await res.text()));
    }
  });

  it('stays out of every .pkpass path', async () => {
    const wallet = await get(`/wallet/v1/passes/${TYPE}/${pass.serial}`, {
      authorization: `ApplePass ${deviceToken(pass)}`,
    });
    expect(wallet.status).toBe(200);
    const walletText = zipText(new Uint8Array(await wallet.arrayBuffer()));
    expect(walletText).toContain('"barcodes"');
    expectClean('wallet', walletText, offDevice);
    const link = await get(`/p/${await linkToken(kit.env, pass)}/pass.pkpass`);
    expect(link.status).toBe(200);
    expectClean('link', zipText(new Uint8Array(await link.arrayBuffer())), offDevice);
    const bundle = await get('/api/v1/me/passes.pkpasses', holder);
    expect(bundle.status).toBe(200);
    expectClean('pkpasses', zipText(new Uint8Array(await bundle.arrayBuffer())), offDevice);
    // Email attachments, bundles, prints and sandbox all read this one producer (timed-variant.ts).
    const bytes = await currentPassBytes(kit.ctx, pass);
    if (!bytes) throw new Error('no bytes');
    expectClean('currentPassBytes', zipText(bytes), offDevice);
  });

  it('stays out of a ROLLING_CODE_MISSING problem', async () => {
    // The kit's plain template binds no barcode to the scan code, so the splice finds nothing to replace.
    const broken = await kit.pass();
    await startRolling(kit, broken);
    const code = (await mintRolling(kit.ctx, broken, 'A'))?.scanCode ?? '';
    expect(code).not.toBe('');
    const res = await get(`/wallet/v1/passes/${TYPE}/${broken.serial}`, {
      authorization: `ApplePass ${deviceToken(broken)}`,
    });
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain('ROLLING_CODE_MISSING');
    expect(body).not.toContain(code);
    expectClean('problem', body);
  });

  it('serves a removed pass stripped, with no barcode and no static code (N1)', async () => {
    const templateId = await kit.scanTemplate('Canary removed', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const gone = await rememberAuthToken(kit.env, await kit.scanPass(templateId, {}));
    await startRolling(kit, gone);
    const code = (await mintRolling(kit.ctx, gone, 'A'))?.scanCode ?? '';
    expect(code).not.toBe('');
    const removed = await app.request(
      `${ORIGIN}/api/v1/passes/${gone.id}/remove`,
      { method: 'POST', headers: { ...api, 'content-type': 'application/json' }, body: '{}' },
      kit.env,
    );
    expect(removed.status).toBe(200);
    const res = await get(`/wallet/v1/passes/${TYPE}/${gone.serial}`, {
      authorization: `ApplePass ${deviceToken(gone)}`,
    });
    expect(res.status).toBe(200);
    const text = zipText(new Uint8Array(await res.arrayBuffer()));
    expect(text).toContain('"voided"');
    expect(text).not.toContain('"barcodes"');
    expect(text).not.toContain(code);
  });

  it('stays out of the org export and the webhook journal', async () => {
    for (const entity of EXPORT_ENTITIES) {
      const { rows } = await exportPage(kit.env.DB, entity, kit.org.id, 0, 1000);
      expectClean(`export ${entity.name}`, JSON.stringify(rows));
    }
    const feed = await all(kit.env.DB, 'SELECT * FROM event_feed WHERE pass_id = ?', [pass.id]);
    expectClean('event_feed', JSON.stringify(feed));
  });

  it('has no key material or rolling code in the OpenAPI, snapshot or reference examples', () => {
    const texts = {
      openapi: JSON.stringify(buildOpenApiDocument(app)),
      ...docs,
    };
    expect(Object.keys(texts).length).toBeGreaterThan(5);
    const names =
      /"(scanCode|scan_code|keyHex|handleRef|rollingSeed|rollingKey|totpDetails|seed)"\s*:/;
    for (const [name, text] of Object.entries(texts)) {
      expect(names.exec(text)?.[1], name).toBeUndefined();
      const strings = [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((s) => s[1]);
      expect(
        strings.filter((s) => parseRollingCode(s)),
        name,
      ).toEqual([]);
    }
  });
});
