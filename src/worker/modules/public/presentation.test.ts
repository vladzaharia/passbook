import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  type Fixtures,
  fakeAuth,
  fixtures,
  linkToken,
  makeOrg,
  makeSession,
  makeTemplate,
  makeUser,
  type OrgRow,
  persistTemplate,
  type SessionFixture,
  type UserRow,
} from '../../../../test/helpers/index.ts';
import { fixtureToken } from '../../../../test/helpers/tokens.ts';
import { sha1Hex } from '../../../passkit/sign/index.ts';
import type { InMemoryTemplateRegistry } from '../../../passkit/template/in-memory-registry.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import { DROP_SCRIPT } from '../../../shared/pass-offline.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { qrDataUri } from '../../../web/ui/qr-tile.tsx';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import { nullLogger } from '../../platform/log.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { fakeLimiter, harness, ORIGIN, type TestHarness } from '../auth/test-support.ts';
import { ensurePlatformIdentity } from '../identities/repo.ts';
import { PLATFORM_IDENTITY_ID } from '../identities/resolver.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { rotateLink } from '../passes/pass-service-delivery.ts';
import { ICON_PNG } from '../passes/pass-test-fixtures.ts';
import type { Pass } from '../passes/repo.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { sealScanCode } from '../passes/scan-code-seal.ts';
import { key, ORIGIN as SCAN_ORIGIN, setupScanKit } from '../scan/test-kit.ts';
import { presentationForPass } from './presentation.ts';
import { assertPassSnapshot, capturePassSnapshot } from './snapshot.ts';

const NOW = Date.UTC(2026, 10, 9, 12);
const PRIMARY = 'PRIMARY-CREDENTIAL-42';
const ALT_TEXT = 'PRESENTATION-ALT-TEXT-42';
const SECONDARY = 'SECONDARY-CREDENTIAL-43';
const LEGACY = 'LEGACY-CREDENTIAL-44';
// Storage lasts for the whole file and scan codes are unique, so each case draws a new one.
let SCAN_CODE = '';

let h: TestHarness;
let f: Fixtures;
let ctx: ServiceContext;
let org: OrgRow;
let user: UserRow;
let session: SessionFixture;
let template: ResolvedTemplate;
let templateRegistry: InMemoryTemplateRegistry;

beforeEach(async () => {
  h = await harness(
    { RL_PUBLIC: fakeLimiter(1000) as unknown as RateLimit },
    { clock: new ManualClock(NOW) },
  );
  f = fixtures(h.env, h.clock);
  SCAN_CODE = `S${f.ids.id().replaceAll('-', '').toUpperCase()}`
    .replace(/[0189]/g, (c) => 'ABCD'['0189'.indexOf(c)] as string)
    .slice(0, 26);
  ctx = createServiceContext(h.env, { clock: h.clock });
  org = await makeOrg(f, { name: 'Cedar Gate' });
  user = await makeUser(f);
  session = await makeSession(f, { userId: user.id });
  ({ resolved: template, registry: templateRegistry } = makeTemplate({
    id: `presentation-${f.ids.token(6)}`,
  }));
});

afterEach(() => h.restore());

/** Store the pass.json and scan code just as a published pass would have them. */
async function passWith(
  options: {
    json?: Record<string, unknown>;
    scanCode?: string | null;
    ownerId?: string;
    mode?: 'live' | 'test';
    holderEmail?: string;
    title?: string;
  } = {},
): Promise<Pass> {
  await ensurePlatformIdentity(f.env, f.clock.now(), nullLogger);
  await persistTemplate(f, template, { registry: templateRegistry });
  const id = f.ids.id();
  const objectKey = `passes/${id}/v1-${f.ids.token(4)}.pkpass`;
  await h.env.BUCKET.put(objectKey, new Uint8Array([1, 2, 3]));
  const link = await fixtureToken(h.env, id, org.id, f.ids.token());
  const auth = await fixtureToken(h.env, id, org.id, f.ids.token(), 'apple-auth');
  const stored = options.scanCode === undefined ? SCAN_CODE : options.scanCode;
  await run(
    h.env.DB,
    `INSERT INTO passes
    (id, org_id, identity_id, serial, template_id, template_version, auth_token, download_token,
     web_service_url, personalization, holder_email, owner_user_id, scan_code, display_title, mode,
     object_key, modified_at, created_at, pending_cause)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'create')`,
    [
      id,
      org.id,
      PLATFORM_IDENTITY_ID,
      f.ids.token(16),
      template.id,
      template.version,
      auth.mac,
      link.mac,
      `${f.env.PUBLIC_BASE_URL}/wallet`,
      JSON.stringify({ memberName: 'Alex Morgan' }),
      options.holderEmail ?? null,
      options.ownerId ?? user.id,
      stored ? await scanCodeDigest(stored) : null,
      options.title ?? 'Guest admission',
      options.mode ?? 'live',
      objectKey,
      f.clock.now(),
      f.clock.now(),
    ],
  );
  await link.seal();
  await auth.seal();
  if (stored) {
    const { envelope } = await sealScanCode(h.env, stored, id, org.id);
    await run(
      h.env.DB,
      `INSERT INTO pass_scan_code_seals (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        org.id,
        options.mode ?? 'live',
        envelope.kekVersion,
        envelope.iv,
        envelope.wrappedDek,
        envelope.ciphertext,
      ],
    );
  }
  // The pass_created trigger inserts the current version.
  const version = await run(h.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
    JSON.stringify({
      formatVersion: 1,
      organizationName: org.name,
      description: 'Admission',
      generic: { primaryFields: [] },
      ...options.json,
    }),
    id,
  ]);
  expect(version.changes).toBe(1);
  const pass = await getPass(h.env.DB, id);
  if (!pass) throw new Error('Pass fixture was not stored');
  return pass;
}

const publicPath = async (pass: Pass) => `/p/${await linkToken(h.env, pass)}/barcode`;
const ownerPath = (pass: Pass) => `/api/v1/me/passes/${pass.id}/barcode`;
const publicGet = (path: string) => h.call(path, { headers: { accept: 'text/html' } });
const ownerGet = (path: string, headers = session.headers) =>
  h.call(path, { headers: { ...headers, accept: 'application/json' } });

function bodyOf(html: string): string {
  const match = /<body(?:\s[^>]*)?>([\s\S]*?)<\/body>/i.exec(html);
  expect(match, 'HTML body').not.toBeNull();
  return match?.[1] ?? '';
}

async function presentationHtml(res: Response, secrets: string[]): Promise<string> {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toMatch(/^text\/html\b/i);
  expect(res.headers.get('cache-control')).toContain('private');
  expect(res.headers.get('cache-control')).toContain('no-store');
  const html = await res.text();
  expect(html).toMatch(/<!doctype html>/i);
  // A script only comes with the door view's saved-note, once and nonced; it carries no credential.
  expect(html.match(/<script\b/gi)?.length ?? 0).toBe(html.includes('data-door-saved') ? 1 : 0);
  if (html.includes('data-door-saved')) expect(html).toMatch(/<script nonce="[^"]+">/);
  const body = bodyOf(html);
  for (const secret of secrets) expect(body).not.toContain(secret);
  // The pass title can be a holder's name: the tab, the link preview and the manifest stay neutral.
  expect(html).toContain('<title>Barcode · ');
  expect(html).toContain('<meta property="og:title" content="Barcode">');
  // No page links a manifest: a shortcut opens the saved door view in the browser, not as an app.
  expect(html.match(/rel=["']?manifest\b/gi) ?? []).toEqual([]);
  return html;
}

/** Compare the actual rendered paths with bwip's output for the expected bytes and symbology. */
function expectDrawing(
  html: string,
  bcid: string,
  label: string,
  options: Record<string, unknown>,
) {
  const figure = /<figure\b[^>]*data-format="([^"]+)"[^>]*>([\s\S]*?)<\/figure>/i.exec(
    bodyOf(html),
  );
  expect(figure, 'presentation barcode').not.toBeNull();
  expect(figure?.[1]).toBe(bcid);
  const svg = figure?.[2] ?? '';
  expect(svg).toMatch(/<svg\b[^>]*\brole="img"/i);
  expect(svg).toContain(`aria-label="${label} presentation barcode"`);
  const expected = toSvg({ bcid, paddingwidth: 0, paddingheight: 0, ...options });
  const paths = (markup: string) =>
    [...markup.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
  const expectedPaths = paths(expected);
  expect(expectedPaths.length).toBeGreaterThan(0);
  expect(paths(svg)).toEqual(expectedPaths);
  expect(/\bviewBox="([^"]+)"/.exec(svg)?.[1]).toBe(/\bviewBox="([^"]+)"/.exec(expected)?.[1]);
}

async function expectUnavailable(res: Response, secrets: string[]) {
  const html = await presentationHtml(res, secrets);
  const body = bodyOf(html);
  const text = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  expect(text).toMatch(/barcode unavailable/i);
  expect(body).toMatch(/role="status"/);
  expect(body).not.toMatch(/<figure\b[^>]*class="presentation-figure"/);
}

async function expectDenied(res: Response, secrets: string[]) {
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(res.status).toBeLessThan(500);
  const body = await res.text();
  for (const secret of secrets) expect(body).not.toContain(secret);
  expect(body).not.toContain('class="presentation-figure"');
}

const primaryJson = {
  barcodes: [
    {
      format: 'PKBarcodeFormatCode128',
      message: PRIMARY,
      messageEncoding: 'iso-8859-1',
      altText: ALT_TEXT,
    },
    { format: 'PKBarcodeFormatQR', message: SECONDARY, messageEncoding: 'utf-8' },
  ],
  barcode: { format: 'PKBarcodeFormatPDF417', message: LEGACY, messageEncoding: 'utf-8' },
};

describe('presentation barcode', () => {
  it('uses the first PassKit barcode exactly, ahead of later, legacy and scan codes', async () => {
    const pass = await passWith({ json: primaryJson });
    expect(await presentationForPass(ctx, pass)).toEqual({
      orgName: 'Cedar Gate',
      brand: expect.objectContaining({ name: 'Cedar Gate', mark: 'full' }),
      passTitle: 'Guest admission',
      mode: 'live',
      expiresAt: null,
      rolling: false,
      livePaint: null,
      barcode: {
        format: 'PKBarcodeFormatCode128',
        bcid: 'code128',
        message: PRIMARY,
        square: false,
        encoding: 'iso-8859-1',
      },
    });
    const detail = await ownerGet(`/api/v1/me/passes/${pass.id}`);
    expect(detail.status).toBe(200);
    const dto = (await detail.json()) as { passJson: Record<string, unknown> };
    expect(dto.passJson).toMatchObject(primaryJson);

    for (const res of [await publicGet(await publicPath(pass)), await ownerGet(ownerPath(pass))]) {
      const html = await presentationHtml(res, [PRIMARY, SECONDARY, LEGACY, SCAN_CODE, ALT_TEXT]);
      expectDrawing(html, 'code128', 'Code 128', {
        text: PRIMARY,
        binarytext: true,
        height: 22,
      });
    }
  });

  it('uses the legacy PassKit barcode if there is no modern primary', async () => {
    const pass = await passWith({
      json: {
        barcodes: [],
        barcode: { format: 'PKBarcodeFormatQR', message: LEGACY, messageEncoding: 'utf-8' },
      },
    });
    expect((await presentationForPass(ctx, pass)).barcode).toEqual({
      format: 'PKBarcodeFormatQR',
      bcid: 'qrcode',
      message: LEGACY,
      square: true,
      encoding: 'utf-8',
    });
    const html = await presentationHtml(await publicGet(await publicPath(pass)), [
      LEGACY,
      SCAN_CODE,
    ]);
    expectDrawing(html, 'qrcode', 'QR', { text: LEGACY });
  });

  it('projects only the persisted scan code as QR when neither PassKit barcode exists', async () => {
    const pass = await passWith({ json: { barcodes: [] } });
    expect((await presentationForPass(ctx, pass)).barcode).toEqual({
      format: 'PKBarcodeFormatQR',
      bcid: 'qrcode',
      message: SCAN_CODE,
      square: true,
      encoding: 'utf-8',
    });
    for (const res of [await publicGet(await publicPath(pass)), await ownerGet(ownerPath(pass))]) {
      const html = await presentationHtml(res, [SCAN_CODE, pass.serial, pass.authToken]);
      expectDrawing(html, 'qrcode', 'QR', { text: SCAN_CODE });
    }
  });

  it('renders the declared ISO-8859-1 bytes, rather than silently changing them to UTF-8', async () => {
    const message = 'CAFÉ-CREDENTIAL';
    const pass = await passWith({
      json: {
        barcodes: [{ format: 'PKBarcodeFormatQR', message, messageEncoding: 'iso-8859-1' }],
      },
    });
    expect((await presentationForPass(ctx, pass)).barcode).toEqual({
      format: 'PKBarcodeFormatQR',
      bcid: 'qrcode',
      message,
      square: true,
      encoding: 'iso-8859-1',
    });
    const html = await presentationHtml(await publicGet(await publicPath(pass)), [
      message,
      SCAN_CODE,
    ]);
    expectDrawing(html, 'qrcode', 'QR', { text: message, binarytext: true });
  });

  it('shows an unavailable state instead of inventing a code when no code was persisted', async () => {
    const pass = await passWith({ json: { barcodes: [] }, scanCode: null });
    expect((await presentationForPass(ctx, pass)).barcode).toBeNull();
    for (const res of [await publicGet(await publicPath(pass)), await ownerGet(ownerPath(pass))]) {
      await expectUnavailable(res, [pass.serial, pass.authToken]);
    }
  });

  it.each([
    [
      'unknown format',
      { format: 'PKBarcodeFormatUnknown', message: PRIMARY, messageEncoding: 'utf-8' },
    ],
    ['empty message', { format: 'PKBarcodeFormatQR', message: '', messageEncoding: 'utf-8' }],
    ['missing message', { format: 'PKBarcodeFormatQR', messageEncoding: 'utf-8' }],
    ['non-string message', { format: 'PKBarcodeFormatQR', message: 17, messageEncoding: 'utf-8' }],
    ['empty encoding', { format: 'PKBarcodeFormatQR', message: PRIMARY, messageEncoding: '' }],
    ['invalid encoding', { format: 'PKBarcodeFormatQR', message: PRIMARY, messageEncoding: 17 }],
  ])('does not fall through an invalid primary (%s)', async (_name, primary) => {
    const pass = await passWith({
      json: {
        barcodes: [
          primary,
          { format: 'PKBarcodeFormatQR', message: SECONDARY, messageEncoding: 'utf-8' },
        ],
        barcode: { format: 'PKBarcodeFormatQR', message: LEGACY, messageEncoding: 'utf-8' },
      },
    });
    expect((await presentationForPass(ctx, pass)).barcode).toBeNull();
    for (const res of [await publicGet(await publicPath(pass)), await ownerGet(ownerPath(pass))]) {
      await expectUnavailable(res, [PRIMARY, SECONDARY, LEGACY, SCAN_CODE]);
    }
  });

  it.each([
    ['invalid EAN-13 data', 'PKBarcodeFormatEAN13', '12AB34', 'utf-8'],
    ['unrepresentable Latin-1', 'PKBarcodeFormatQR', 'TICKET-🎫', 'iso-8859-1'],
    ['unknown character encoding', 'PKBarcodeFormatQR', PRIMARY, 'not-a-charset'],
    ['unsupported ISO-2022-JP', 'PKBarcodeFormatQR', '日本', 'ISO-2022-JP'],
  ])('does not replace unencodable content (%s)', async (_name, format, message, encoding) => {
    const pass = await passWith({
      json: {
        barcodes: [
          { format, message, messageEncoding: encoding },
          { format: 'PKBarcodeFormatQR', message: SECONDARY, messageEncoding: 'utf-8' },
        ],
        barcode: { format: 'PKBarcodeFormatQR', message: LEGACY, messageEncoding: 'utf-8' },
      },
    });
    expect((await presentationForPass(ctx, pass)).barcode).toMatchObject({
      format,
      message,
      encoding,
    });
    for (const res of [await publicGet(await publicPath(pass)), await ownerGet(ownerPath(pass))]) {
      await expectUnavailable(res, [message, SECONDARY, LEGACY, SCAN_CODE]);
    }
  });

  it.each([
    'expired',
    'JSON-voided',
    'status-voided',
    'removed',
    'deleted',
    'suspended organization',
    'deleted organization',
  ])('denies credentials from an inactive pass (%s) on both routes', async (state) => {
    const json: Record<string, unknown> = { ...primaryJson };
    if (state === 'expired') json.expirationDate = '2026-01-01T00:00:00Z';
    if (state === 'JSON-voided') json.voided = true;
    const pass = await passWith({ json });
    // Before the state change: a deleted pass keeps no sealed copy to reveal the link from.
    const link = await linkToken(h.env, pass);
    if (state === 'status-voided') {
      await run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    } else if (state === 'removed') {
      await run(h.env.DB, 'UPDATE passes SET removed_at = ? WHERE id = ?', [NOW, pass.id]);
    } else if (state === 'deleted') {
      await run(h.env.DB, 'UPDATE passes SET deleted_at = ? WHERE id = ?', [NOW, pass.id]);
    } else if (state === 'suspended organization' || state === 'deleted organization') {
      await run(h.env.DB, 'UPDATE orgs SET status = ? WHERE id = ?', [
        state === 'suspended organization' ? 'suspended' : 'deleted',
        org.id,
      ]);
    }
    for (const res of [await publicGet(`/p/${link}/barcode`), await ownerGet(ownerPath(pass))]) {
      await expectDenied(res, [PRIMARY, SECONDARY, LEGACY, SCAN_CODE]);
    }

    const canBeMissing = state === 'deleted' || state.endsWith('organization');
    const detail = await ownerGet(`/api/v1/me/passes/${pass.id}`);
    if (canBeMissing) expect([200, 404]).toContain(detail.status);
    else expect(detail.status).toBe(200);
    if (detail.status === 200) {
      const dto = (await detail.json()) as { passJson: Record<string, unknown> };
      expect(dto.passJson).not.toHaveProperty('barcode');
      expect(dto.passJson).not.toHaveProperty('barcodes');
      const json = JSON.stringify(dto.passJson);
      for (const secret of [PRIMARY, SECONDARY, LEGACY, SCAN_CODE, ALT_TEXT])
        expect(json).not.toContain(secret);
    }

    const preview = await publicGet(`/p/${link}`);
    expect(preview.status).toBe(canBeMissing ? 404 : 200);
    const previewHtml = await preview.text();
    for (const secret of [PRIMARY, SECONDARY, LEGACY, SCAN_CODE, ALT_TEXT])
      expect(previewHtml).not.toContain(secret);
    expect(previewHtml).not.toMatch(/<figure\b[^>]*class="pc-barcode"/);
    const primaryPath = /<path\b[^>]*\sd="([^"]+)"/.exec(
      toSvg({
        bcid: 'code128',
        text: PRIMARY,
        binarytext: true,
        paddingwidth: 0,
        paddingheight: 0,
        height: 12,
      }),
    )?.[1];
    expect(primaryPath).toBeTruthy();
    expect(previewHtml).not.toContain(`d="${primaryPath}"`);
  });

  it('quarantines a legacy test pass across public links, assets and the owner portfolio', async () => {
    const holder = 'PRIVATE-HOLDER-93';
    const email = 'private-holder@example.test';
    const fileSecret = `PRIVATE-PKPASS-${holder}`;
    const pass = await passWith({
      mode: 'test',
      holderEmail: email,
      title: holder,
      json: {
        ...primaryJson,
        generic: { primaryFields: [{ key: 'name', label: 'Member', value: holder }] },
      },
    });
    await h.env.BUCKET.put(pass.objectKey, fileSecret);
    const sha1 = await sha1Hex(ICON_PNG);
    const assetNames = ['icon.png', 'logo.png', 'strip.png', 'thumbnail@3x.png'];
    const assetEtags = new Map<string, string>();
    for (const name of assetNames) {
      const r2Key = `presentation-assets/${pass.id}/${name}`;
      await h.env.BUCKET.put(r2Key, ICON_PNG);
      await run(
        h.env.DB,
        `INSERT INTO pass_assets (pass_id, name, r2_key, sha1, size, width, height, crc32, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [pass.id, name, r2Key, sha1, ICON_PNG.length, 38, 38, null, NOW],
      );
    }
    const safe = await passWith({ scanCode: null });
    const current = await getPass(h.env.DB, pass.id);
    if (!current) throw new Error('Test pass fixture was not stored');
    const pagePath = `/p/${await linkToken(h.env, pass)}`;

    const preview = await publicGet(pagePath);
    expect(preview.status).toBe(200);
    expect(await preview.text()).toContain(holder);
    await presentationHtml(await publicGet(await publicPath(pass)), [PRIMARY, SCAN_CODE]);
    await presentationHtml(await ownerGet(ownerPath(pass)), [PRIMARY, SCAN_CODE]);
    const file = await h.call(`${pagePath}/pass.pkpass`);
    expect(file.status).toBe(200);
    const fileEtag = file.headers.get('etag') ?? '*';
    expect(await file.text()).toBe(fileSecret);
    for (const name of assetNames) {
      const response = await h.call(`${pagePath}/assets/${name}`);
      expect(response.status).toBe(200);
      assetEtags.set(name, response.headers.get('etag') ?? '*');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(ICON_PNG);
    }
    const detail = await ownerGet(`/api/v1/me/passes/${pass.id}`);
    expect(detail.status).toBe(200);
    expect(await detail.text()).toContain(holder);
    const beforeList = await ownerGet('/api/v1/me/passes');
    expect(beforeList.status).toBe(200);
    const before = (await beforeList.json()) as { items: { id: string }[] };
    expect(before.items.map((item) => item.id)).toContain(pass.id);

    const snapshot = await capturePassSnapshot(ctx, current);
    await expect(assertPassSnapshot(ctx, snapshot)).resolves.toBeUndefined();
    await run(h.env.DB, 'UPDATE passes SET test_data_quarantined = 1 WHERE id = ?', [pass.id]);
    await expect(assertPassSnapshot(ctx, snapshot)).rejects.toMatchObject({ status: 404 });
    await expect(capturePassSnapshot(ctx, current)).rejects.toMatchObject({ status: 404 });

    const secrets = [
      holder,
      email,
      fileSecret,
      PRIMARY,
      SECONDARY,
      LEGACY,
      ALT_TEXT,
      SCAN_CODE,
      pass.authToken,
    ];
    for (const path of [pagePath, await publicPath(pass), `${pagePath}/pass.pkpass`]) {
      const response = await h.call(path);
      expect(response.status).toBe(404);
      response.headers.forEach((value) => {
        for (const secret of secrets) expect(value).not.toContain(secret);
      });
      await expectDenied(response, secrets);
    }
    const conditionalFile = await h.call(`${pagePath}/pass.pkpass`, {
      headers: { 'if-none-match': fileEtag },
    });
    await expectProblem(conditionalFile, 404, 'LINK_NOT_FOUND');
    await expectDenied(conditionalFile, secrets);
    for (const name of assetNames) {
      const requests: Record<string, string>[] = [
        {},
        { 'if-none-match': assetEtags.get(name) ?? '*' },
      ];
      for (const headers of requests) {
        const response = await h.call(`${pagePath}/assets/${name}`, { headers });
        await expectProblem(response, 404, 'LINK_NOT_FOUND');
        expect(response.headers.get('content-type')).not.toContain('image/png');
        await expectDenied(response, secrets);
      }
    }
    for (const path of [ownerPath(pass), `/api/v1/me/passes/${pass.id}`]) {
      const response = await ownerGet(path);
      await expectProblem(response, 404, 'PASS_NOT_FOUND');
      await expectDenied(response, secrets);
    }
    const list = await ownerGet('/api/v1/me/passes');
    expect(list.status).toBe(200);
    const listText = await list.text();
    for (const secret of secrets) expect(listText).not.toContain(secret);
    const after = JSON.parse(listText) as { items: { id: string }[] };
    expect(after.items.map((item) => item.id)).toEqual([safe.id]);
  });

  it('requires a real session and checks ownership on the holder endpoint', async () => {
    const pass = await passWith({ json: primaryJson });
    const stranger = await makeUser(f);
    const strangerSession = await makeSession(f, { userId: stranger.id });
    const foreign = await ownerGet(ownerPath(pass), strangerSession.headers);
    await expectProblem(foreign, 404, 'PASS_NOT_FOUND');
    await expectDenied(foreign, [PRIMARY, SECONDARY, LEGACY, SCAN_CODE]);
    const anonymous = await h.call(ownerPath(pass));
    expect(anonymous.status).toBe(401);
    await expectDenied(anonymous, [PRIMARY, SECONDARY, LEGACY, SCAN_CODE]);

    const mine = await presentationHtml(await ownerGet(ownerPath(pass)), [PRIMARY, SCAN_CODE]);
    expectDrawing(mine, 'code128', 'Code 128', {
      text: PRIMARY,
      binarytext: true,
      height: 22,
    });
  });

  it('denies malformed, unknown and rotated bearer links but accepts the new link', async () => {
    const pass = await passWith({ json: primaryJson });
    await presentationHtml(await publicGet(await publicPath(pass)), [PRIMARY, SCAN_CODE]);
    const oldPath = await publicPath(pass);
    const rotated = await rotateLink(ctx, { type: 'user', id: user.id }, pass.id, null);
    for (const path of ['/p/short/barcode', `/p/${'z'.repeat(43)}/barcode`, oldPath]) {
      const res = await publicGet(path);
      expect(res.status).toBe(404);
      // Only the nonced drop script, byte for byte (static; it names no token).
      const scripts = [
        ...(await res.clone().text()).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi),
      ];
      expect(scripts.length).toBe(1);
      expect(scripts[0]?.[1]).toMatch(/^ nonce="[^"]+"$/);
      expect(scripts[0]?.[2]).toBe(DROP_SCRIPT);
      await expectDenied(res, [PRIMARY, SECONDARY, LEGACY, SCAN_CODE]);
    }
    const html = await presentationHtml(
      await publicGet(`${new URL(rotated.publicUrl).pathname}/barcode`),
      [PRIMARY, SCAN_CODE],
    );
    expectDrawing(html, 'code128', 'Code 128', {
      text: PRIMARY,
      binarytext: true,
      height: 22,
    });
  });

  it('keeps the page-opening QR distinct from the presentation action', async () => {
    const pass = await passWith({ json: primaryJson });
    const page = `/p/${await linkToken(h.env, pass)}`;
    const res = await h.call(page, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36',
      },
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`href="${page}/barcode"`);
    expect(html).toMatch(/<figure\b[^>]*class="pc-barcode"[^>]*data-format="code128"/);
    expect(html).toContain(ALT_TEXT);
    expect(html).toContain(qrDataUri(toSvg, `${ORIGIN}${page}`));
    expect(html).not.toContain(qrDataUri(toSvg, PRIMARY));
    expect(html).toContain('Scan with your iPhone camera.');
  });

  it('offers the saved note and wake lock on the bearer door view only, with one nonced script and no credential in it', async () => {
    const pass = await passWith({ json: primaryJson });
    const res = await publicGet(await publicPath(pass));
    const html = await res.text();
    const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(
      res.headers.get('content-security-policy') ?? '',
    )?.[1];
    expect(nonce).toBeTruthy();
    expect(html).toContain('data-door-saved');
    expect(html).toContain('Works offline');
    expect(html).not.toContain('Save for offline');
    expect(html.match(/<script\b/g)).toHaveLength(1);
    expect(html).toContain(`<script nonce="${nonce}">`);
    const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    for (const secret of [PRIMARY, SECONDARY, LEGACY, SCAN_CODE])
      expect(script).not.toContain(secret);
    expect(res.headers.get('cache-control')).toContain('no-store');
    // The signed-in holder's page is not a bearer link: nothing to save.
    const owner = await (await ownerGet(ownerPath(pass))).text();
    expect(owner).not.toContain('data-door-saved');
    expect(owner).not.toContain('rel="manifest"');
    expect(owner).not.toMatch(/<script\b/);
  });

  it('sends the pass expiry as a header and keeps the token out of the saved page', async () => {
    const pass = await passWith({
      json: { ...primaryJson, expirationDate: '2099-01-01T00:00:00Z' },
    });
    const door = await publicPath(pass);
    const token = door.split('/')[2] as string;
    const res = await publicGet(door);
    expect(res.headers.get('x-pass-expires-at')).toBe(String(Date.parse('2099-01-01T00:00:00Z')));
    const html = await res.text();
    expect(html).not.toContain(token);
    expect(html).not.toContain('data-expires');
    expect(html).toContain('href="./"');
    // The way back lands on the pass page.
    const back = await publicGet(`/p/${token}/`);
    expect(back.status).toBe(308);
    expect(back.headers.get('location')).toBe(`/p/${token}`);
    expect((await publicGet('/p/short/')).status).toBe(404);
  });

  it('has no door-view manifest', async () => {
    const pass = await passWith({ json: primaryJson });
    const res = await publicGet(`${await publicPath(pass)}/manifest.webmanifest`);
    expect(res.headers.get('content-type') ?? '').not.toContain('manifest');
  });

  it('drops the saved copy from the 404 page of a retired pass or door link, with no token in it', async () => {
    const pass = await passWith({ json: primaryJson });
    const old = await publicPath(pass);
    await rotateLink(ctx, { type: 'user', id: user.id }, pass.id, null);
    for (const path of [old, old.replace('/barcode', '')]) {
      const res = await publicGet(path);
      expect(res.status).toBe(404);
      const html = await res.text();
      const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(
        res.headers.get('content-security-policy') ?? '',
      )?.[1];
      expect(html).toContain(`<script nonce="${nonce}">`);
      expect(html).toContain("caches.delete('barcode:'");
      expect(html).not.toContain(old.split('/')[2] as string);
    }
  });

  it('serves the worker and the save controls as static scripts that name no pass', async () => {
    for (const path of ['/p/sw.js', '/p/save.js']) {
      const res = await publicGet(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/javascript');
      expect(await res.text()).not.toMatch(/[A-Za-z0-9_-]{43}/);
    }
  });

  it('serves the barcode page worker from /p/sw.js, which no token can reach', async () => {
    const res = await h.call('/p/sw.js', { headers: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/javascript\b/);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const source = await res.text();
    expect(source).toContain('/barcode$/');
    expect(source).toContain('caches.delete(name)');
  });

  it('gives an Android phone Save to this phone and no Apple badge or QR', async () => {
    const pass = await passWith({ json: primaryJson });
    const res = await h.call(`/p/${await linkToken(h.env, pass)}`, {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
      },
    });
    const html = await res.text();
    expect(html).toContain('Save to this phone');
    expect(html).toContain('For Apple Wallet, open this page on an iPhone.');
    expect(html).not.toContain('data-awb=');
    expect(html).not.toContain('wl-add-scan');
    expect(html).not.toContain('/apple/badge/');
    expect(html.indexOf('wl-hero-action')).toBeLessThan(html.indexOf('For Apple Wallet'));
  });

  it.each(['primary', 'persisted'])(
    'presents the %s credential without bypassing scanner authority',
    async (source) => {
      const kit = await setupScanKit();
      kit.clock.set(NOW);
      const actions = [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] as const;
      const template = kit.registry.add({
        id: `presentation-scan-${kit.fx.ids.token(6)}`,
        orgId: kit.org.id,
        manifest: { ...kit.template.manifest, scan: { actions: [...actions] } },
        passJson: {
          ...kit.template.passJson,
          ...(source === 'primary'
            ? {
                barcodes: [
                  { format: 'PKBarcodeFormatQR', message: PRIMARY, messageEncoding: 'utf-8' },
                ],
              }
            : {}),
        },
        assets: { 'icon.png': ICON_PNG },
      });
      await persistTemplate(kit.fx, template, { registry: kit.registry });
      await approveAppleRelease(kit, { templateId: template.id, version: template.version });
      const pass = await kit.scanPass(template.id);
      const barcode = (await presentationForPass(kit.ctx, pass)).barcode;
      expect(barcode).not.toBeNull();
      if (!barcode) throw new Error('Expected a presentation credential');
      expect(barcode).toMatchObject({
        format: 'PKBarcodeFormatQR',
        message: source === 'primary' ? PRIMARY : pass.scanCode,
        encoding: 'utf-8',
      });
      if (source === 'primary') expect(barcode.message).not.toBe(pass.scanCode);

      const app = createApp({ stores: fakeAuth(SCAN_ORIGIN).stores, clock: kit.clock });
      const page = await app.request(`${SCAN_ORIGIN}${await publicPath(pass)}`, {}, kit.env);
      const html = await presentationHtml(page, [barcode.message]);
      expectDrawing(html, 'qrcode', 'QR', { text: barcode.message });

      const input = () => ({
        idempotencyKey: key(),
        input: { code: barcode.message, method: 'camera' },
        clientTs: kit.clock.now(),
      });
      // The CSRF origin check runs before authentication, so the request carries its origin.
      const unauthenticated = await kit.post({ origin: SCAN_ORIGIN }, '/resolve', input());
      expect(unauthenticated.status).toBe(401);
      expect(await unauthenticated.json()).toMatchObject({ code: 'SCANNER_UNAUTHENTICATED' });

      const other = await makeOrg(kit.fx, { name: 'Other organization' });
      const otherTemplate = await kit.scanTemplate(
        'Other entry',
        { actions: [...actions] },
        { orgId: other.id },
      );
      const foreign = await kit.scanner({ orgId: other.id, templateIds: [otherTemplate] });
      const denied = await kit.post(foreign.headers, '/resolve', input());
      expect(denied.status).toBe(200);
      expect(await denied.json()).toMatchObject({
        kind: 'refused',
        reason: 'not_found',
        card: null,
        display: null,
      });

      const scanner = await kit.scanner({ templateIds: [template.id] });
      const accepted = await kit.post(scanner.headers, '/resolve', input());
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toMatchObject({ kind: 'ready', card: { passId: pass.id } });
    },
  );
});
