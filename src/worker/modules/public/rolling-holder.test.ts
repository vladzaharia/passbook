import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Fixtures,
  fixtures,
  linkToken,
  makeOrg,
  makePass,
  makeSession,
  makeTemplate,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { fakeLimiter, harness, type TestHarness } from '../auth/test-support.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { scanCodeBarcodeIndexes } from '../passes/rolling-emit.ts';
import { holderProjection, isRollingPass } from '../passes/rolling-holder.ts';
import { prepareRollingSeed } from '../passes/rolling-keys.ts';
import { pageModel } from './service.ts';

let h: TestHarness;
let f: Fixtures;
let session: SessionFixture;
let userId: string;
let orgId: string;

beforeEach(async () => {
  h = await harness({ RL_PUBLIC: fakeLimiter(1000) as unknown as RateLimit });
  f = fixtures(h.env, h.clock);
  const user = await makeUser(f);
  userId = user.id;
  session = await makeSession(f, { userId });
  orgId = (await makeOrg(f, { name: 'Cedar Gate' })).id;
});
afterEach(() => h.restore());

const qr = (message: string) => ({
  format: 'PKBarcodeFormatQR',
  message,
  messageEncoding: 'utf-8',
});

async function makeRolling(passId: string) {
  const ctx = createServiceContext(h.env, { clock: h.clock });
  const plan = await prepareRollingSeed(ctx, await loadKekRing(h.env), orgId, passId);
  await run(
    h.env.DB,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
     SELECT ?, org_id, mode, ?, ?, ?, ?, ?, ?, 600, 1 FROM passes WHERE id = ?`,
    [
      passId,
      plan.envelope.kekVersion,
      plan.envelope.iv,
      plan.envelope.wrappedDek,
      plan.envelope.ciphertext,
      plan.keyVersion,
      plan.handleRef,
      passId,
    ],
  );
}

async function passOf(scanCode: string, rolling: boolean, extra: object[] = [], bound = false) {
  const pass = await makePass(f, {
    orgId,
    template: makeTemplate({ id: `rh-${f.ids.token(6)}` }).resolved,
    ownerUserId: userId,
    scanCode,
  });
  await run(h.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
    JSON.stringify({
      formatVersion: 1,
      organizationName: 'Cedar Gate',
      description: 'Admission',
      generic: {
        primaryFields: bound ? [{ key: 'c', label: 'Code', value: `ID ${scanCode}` }] : [],
      },
      barcodes: [bound ? { ...qr(scanCode), altText: scanCode } : qr(scanCode), ...extra],
      barcode: qr(scanCode),
      ...(bound
        ? { nfc: { message: scanCode }, userInfo: { link: `https://x.test/c/${scanCode}` } }
        : {}),
    }),
    pass.id,
  ]);
  if (rolling) await makeRolling(pass.id);
  return pass;
}

const html = (path: string) => h.call(path, { headers: { accept: 'text/html' } });
const api = (path: string) =>
  h.call(path, { headers: { ...session.headers, accept: 'application/json' } });

/** Every holder route of one pass, as text: body and headers. */
async function tokenOf(passId: string) {
  const row = await getPass(h.env.DB, passId);
  if (!row) throw new Error('pass missing');
  return linkToken(h.env, row);
}

async function holderTexts(pass: { id: string }) {
  const token = await tokenOf(pass.id);
  const routes = [
    () => html(`/p/${token}`),
    () => html(`/p/${token}/barcode`),
    () => api('/api/v1/me/passes'),
    () => api(`/api/v1/me/passes/${pass.id}`),
    () => api(`/api/v1/me/passes/${pass.id}/barcode`),
  ];
  const out: string[] = [];
  for (const call of routes) {
    const res = await call();
    expect(res.status).toBe(200);
    out.push([...res.headers].join('\n'), await res.text());
  }
  return out;
}

describe('rolling holder projection', () => {
  it('static pass: every holder route still shows its scan code', async () => {
    const pass = await passOf('STATICCODE0000000000001', false);
    const t = await holderTexts(pass);
    const [list, detail, door] = [t[5], t[7], t[3]];
    expect(list).toContain('STATICCODE0000000000001');
    expect(detail).toContain('STATICCODE0000000000001');
    expect(door).toContain('data-format="qrcode"');
  });

  it('canary: a rolling pass shows the static code on no holder route', async () => {
    const SCAN = 'ROLLINGSCAN00000000042';
    const pass = await passOf(SCAN, true, [{ ...qr('OTHER-KEPT-CODE') }], true);
    const texts = await holderTexts(pass);
    for (const text of texts) expect(text).not.toContain(SCAN);
    // A barcode that is not the scan code stays.
    expect(texts[7]).toContain('OTHER-KEPT-CODE');
  });

  it('door views of a rolling pass show the placeholder, not a code', async () => {
    const pass = await passOf('ROLLINGSCAN00000000043', true);
    const token = await tokenOf(pass.id);
    for (const res of [
      await html(`/p/${token}/barcode`),
      await api(`/api/v1/me/passes/${pass.id}/barcode`),
    ]) {
      const body = await res.text();
      expect(res.status).toBe(200);
      expect(body).toContain('Needs a connection');
      expect(body).not.toContain('class="presentation-figure"');
      expect(body).not.toContain('ROLLINGSCAN00000000043');
    }
  });

  it('a rolling door view loads the live script, is never saved and offers no save', async () => {
    const ANDROID =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
    const rolling = await passOf('ROLLINGSCAN00000000045', true);
    const plain = await passOf('STATICCODE0000000000009', false);
    const [rt, pt] = [await tokenOf(rolling.id), await tokenOf(plain.id)];
    for (const [path, expectSave] of [
      [`/p/${rt}/barcode`, false],
      [`/api/v1/me/passes/${rolling.id}/barcode`, false],
      [`/p/${pt}/barcode`, true],
    ] as const) {
      const res = await (path.startsWith('/api/') ? api(path) : html(path));
      const body = await res.text();
      expect(res.headers.get('x-pass-save')).toBe(expectSave ? null : 'no');
      expect(body.includes('<script src="/p/live.js" defer>')).toBe(!expectSave);
      expect(body.includes('data-live-img')).toBe(!expectSave);
    }
    const page = (token: string) =>
      h.call(`/p/${token}`, { headers: { accept: 'text/html', 'user-agent': ANDROID } });
    expect(await (await page(pt)).text()).toContain('data-save-phone');
    const rollingPage = await (await page(rt)).text();
    expect(rollingPage).not.toContain('data-save-phone');
    expect(rollingPage).not.toContain('Save to this phone');
  });

  it('a rolling door view of a suspended org is the plain view, with no live script', async () => {
    const pass = await passOf('ROLLINGSCAN00000000046', true);
    const token = await tokenOf(pass.id);
    await run(h.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [orgId]);
    try {
      const body = await (await html(`/p/${token}/barcode`)).text();
      expect(body.includes('data-live-img')).toBe(false);
      expect(body.includes('<script src="/p/live.js" defer>')).toBe(false);
    } finally {
      await run(h.env.DB, "UPDATE orgs SET status = 'active' WHERE id = ?", [orgId]);
    }
  });

  it('serves /p/live.js as a static script that names no pass', async () => {
    const res = await h.call('/p/live.js', { headers: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/javascript\b/);
    expect(await res.text()).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });

  it('the page model of a rolling pass carries no scan-code barcode', async () => {
    const SCAN = 'ROLLINGSCAN00000000044';
    const rolling = await passOf(SCAN, true);
    const plain = await passOf('STATICCODE0000000000002', false);
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const get = async (p: { id: string }) => {
      const pass = await getPass(h.env.DB, p.id);
      return (await pageModel(ctx, pass as never)).passJson;
    };
    expect(await get(rolling)).not.toHaveProperty('barcodes');
    expect(await get(rolling)).not.toHaveProperty('barcode');
    expect(await get(plain)).toHaveProperty('barcodes');
  });

  it('the list costs the same number of queries for rolling and static passes', async () => {
    const passes = [
      await passOf('STATICCODE0000000000003', false),
      await passOf('STATICCODE0000000000005', false),
    ];
    const count = async () => {
      const original = h.env.DB.prepare.bind(h.env.DB);
      let n = 0;
      h.env.DB.prepare = ((sql: string) => {
        n += 1;
        return original(sql);
      }) as never;
      try {
        await api('/api/v1/me/passes');
      } finally {
        h.env.DB.prepare = original as never;
      }
      return n;
    };
    await count();
    const before = await count();
    for (const pass of passes) await makeRolling(pass.id);
    expect(await count()).toBe(before);
  });

  it('isRollingPass reads rolling ids in one call and holderProjection keeps other barcodes', async () => {
    const a = await passOf('ROLLINGSCAN00000000047', true);
    const b = await passOf('STATICCODE0000000000004', false);
    const set = await isRollingPass(h.env.DB, [a.id, b.id]);
    expect([...set]).toEqual([a.id]);
    const json = { barcodes: [qr('S'), qr('KEEP'), qr('S')], barcode: qr('S') };
    expect(scanCodeBarcodeIndexes(json, 'S')).toEqual([0, 2, -1]);
    expect(holderProjection(json, 'S', true)).toEqual({ barcodes: [qr('KEEP')] });
    expect(holderProjection(json, 'S', false)).toBe(json);
  });

  it('strips the code from other strings and logs a code, never the value', () => {
    const SCAN = 'ROLLINGSCAN00000000048';
    const lines: string[] = [];
    const logTo = {
      log: { error: (event: string, data: object) => lines.push(JSON.stringify([event, data])) },
      orgId: 'org',
    };
    const json = {
      barcodes: [{ ...qr(SCAN), altText: SCAN }],
      nfc: { message: SCAN },
      userInfo: { u: `https://x.test/${SCAN}` },
    };
    const out = holderProjection(json, SCAN, true, logTo);
    expect(JSON.stringify(out)).not.toContain(SCAN);
    expect(out).toHaveProperty('nfc');
    expect(lines.join()).toContain('ROLLING_STATIC_BOUND');
    expect(lines.join()).not.toContain(SCAN);
    // A key carrying the code cannot be stripped: the view is withheld.
    expect(
      holderProjection({ userInfo: { [SCAN]: 1 } } as Record<string, unknown>, SCAN, true, logTo),
    ).toEqual({});
  });
});
