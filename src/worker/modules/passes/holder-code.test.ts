import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import {
  linkToken,
  makeSession,
  makeUser,
  rememberAuthToken,
} from '../../../../test/helpers/index.ts';
import { BARCODE_FORMATS } from '../../../shared/pass-view/barcode.ts';
import { classifyRollingRead, rollingWorksUpToS } from '../../../shared/rolling-code.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { presentationCodeSvg } from '../../ssr/presentation-code.tsx';
import { type RollingParsed, verifyRollingRead } from '../scan/rolling-verify.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { gateLiveView, holderLiveCode } from './holder-code.ts';
import type { Pass } from './repo.ts';
import { mintRolling } from './rolling-emit.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { setupTenantTestAuth } from './tenant-test-fixtures.ts';

const stale = vi.hoisted(() => ({ armed: false, calls: 0 }));
vi.mock('../public/repo.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../public/repo.ts')>();
  return {
    ...real,
    currentPublicGeneration: (...args: Parameters<typeof real.currentPublicGeneration>) => {
      if (stale.armed && ++stale.calls > 1) return Promise.resolve(null);
      return real.currentPublicGeneration(...args);
    },
  };
});

/** A response's headers without the values that differ per request (length, date, id, CSP nonce). */
const headerSet = (res: Response) =>
  JSON.stringify(
    [...res.headers]
      .filter(([k]) => !['content-length', 'date', 'x-request-id'].includes(k))
      .map(([k, v]) => [k, v.replace(/'nonce-[^']+'/g, "'nonce'")])
      .sort(),
  );

const ORIGIN = 'https://wallet.test';
const INTERVAL_S = 600;

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let holder: Record<string, string>;
let other: Record<string, string>;
let admin: Record<string, string>;
let limiter: ReturnType<typeof fakeRateLimiter>;
let templateId: string;
let holderEmail = '';

const get = (path: string, headers: Record<string, string> = {}) =>
  Promise.resolve(app.request(`${ORIGIN}${path}`, { headers }, kit.env));

async function rollingPass(holderEmail?: string): Promise<Pass> {
  const pass = await rememberAuthToken(
    kit.env,
    await kit.scanPass(templateId, {}, holderEmail ? { holderEmail } : {}),
  );
  await startRolling(kit, pass, INTERVAL_S);
  return pass;
}

beforeAll(async () => {
  kit = await setupScanKit();
  const auth = await setupTenantTestAuth(kit);
  limiter = fakeRateLimiter({ limit: 1000 });
  Object.assign(kit.env, { RL_HOLDER_CODE: limiter });
  app = createApp({ stores: auth.stores, clock: kit.clock });
  admin = await auth.apiKey({ orgId: kit.org.id });
  const user = await makeUser(kit.fx);
  holder = (await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' })).headers;
  other = (await makeSession(kit.fx, { userId: (await makeUser(kit.fx)).id, amr: 'magic_link' }))
    .headers;
  templateId = await kit.scanTemplate('Holder code', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  holderEmail = user.primaryEmail;
});

const QR = BARCODE_FORMATS.PKBarcodeFormatQR as { bcid: string; square: boolean };
const qrSvgOf = (value: string) =>
  presentationCodeSvg({
    format: 'PKBarcodeFormatQR',
    bcid: QR.bcid,
    message: value,
    square: QR.square,
    encoding: 'utf-8',
  });

describe('GET /p/:token/code and /me/passes/:id/code', () => {
  it('draws the W code the door accepts as access and refuses as a credential', async () => {
    const pass = await rollingPass(holderEmail);
    const token = await linkToken(kit.env, pass);
    const now = kit.clock.now();
    const mint = await mintRolling(kit.ctx, pass, 'W');
    if (!mint) throw new Error('pass does not roll');
    const res = await get(`/p/${token}/code`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as { svg: string; refreshInMs: number; validForMs: number };
    expect(body.svg).toBe(qrSvgOf(mint.value));
    const read = classifyRollingRead(mint.value) as RollingParsed;
    const scope = { orgId: pass.orgId, mode: pass.mode };
    expect((await verifyRollingRead(kit.ctx, scope, read, 'access', now)).ok).toBe(true);
    expect(await verifyRollingRead(kit.ctx, scope, read, 'credential', now)).toEqual({
      ok: false,
      reason: 'portal',
    });
    // Times are relative to the step start and the injected clock.
    const nextIn = mint.stepStartMs + mint.periodS * 1000 - now;
    expect(body.refreshInMs).toBeGreaterThanOrEqual(nextIn);
    expect(body.refreshInMs).toBeLessThanOrEqual(nextIn + 2000);
    expect(body.validForMs).toBe(
      mint.stepStartMs + rollingWorksUpToS(mint.periodS) * 1000 - 15_000 - now,
    );
    const mine = await get(`/api/v1/me/passes/${pass.id}/code`, holder);
    expect(mine.status).toBe(200);
    expect(((await mine.json()) as { svg: string }).svg).toBe(body.svg);
  });

  it('refuses a cross-site fetch and allows same-origin and direct ones', async () => {
    const pass = await rollingPass();
    const token = await linkToken(kit.env, pass);
    expect((await get(`/p/${token}/code`, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await get(`/p/${token}/code`, { 'sec-fetch-site': 'same-site' })).status).toBe(403);
    expect((await get(`/p/${token}/code`, { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    expect((await get(`/p/${token}/code`, { 'sec-fetch-site': 'none' })).status).toBe(200);
  });

  it('answers the same 404 for unknown, foreign, non-rolling and suspended-org passes', async () => {
    const plain = await rememberAuthToken(kit.env, await kit.scanPass(templateId, {}));
    const rolling = await rollingPass(holderEmail);
    const seen: [number, string][] = [];
    const headerSets = new Set<string>();
    const note = async (res: Response, surface: string) => {
      const body = (await res.json()) as { code?: string; detail?: string };
      seen.push([res.status, JSON.stringify({ code: body.code, detail: body.detail })]);
      headerSets.add(`${surface}:${headerSet(res)}`);
    };
    const badge = await rollingPass(holderEmail);
    const staff = await kit.staff('manager');
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [kit.fx.ids.id(), kit.org.id, staff.id, badge.id, kit.clock.now()],
    );
    await note(await get(`/p/${await linkToken(kit.env, badge)}/code`), 'p');
    await note(await get(`/p/${'A'.repeat(43)}/code`), 'p');
    await note(await get(`/p/${await linkToken(kit.env, plain)}/code`), 'p');
    await note(await get(`/api/v1/me/passes/${plain.id}/code`, holder), 'me');
    await note(await get(`/api/v1/me/passes/${rolling.id}/code`, other), 'me');
    await note(await get('/api/v1/me/passes/no-such-pass/code', holder), 'me');
    await run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [kit.org.id]);
    try {
      await note(await get(`/p/${await linkToken(kit.env, rolling)}/code`), 'p');
      await note(await get(`/api/v1/me/passes/${rolling.id}/code`, holder), 'me');
    } finally {
      await run(kit.env.DB, "UPDATE orgs SET status = 'active' WHERE id = ?", [kit.org.id]);
    }
    expect(new Set(seen.map(([status]) => status))).toEqual(new Set([404]));
    expect(new Set(seen.map(([, body]) => body)).size).toBe(1);
    expect(headerSets.size).toBe(2);
  });

  it('refuses a cross-site fetch on /me too', async () => {
    const pass = await rollingPass(holderEmail);
    const res = await get(`/api/v1/me/passes/${pass.id}/code`, {
      ...holder,
      'sec-fetch-site': 'cross-site',
    });
    expect(res.status).toBe(403);
  });

  it('keys /p on the token and the network prefix, so a forwarded link has its own budget', async () => {
    const pass = await rollingPass();
    const token = await linkToken(kit.env, pass);
    limiter.counts.clear();
    await get(`/p/${token}/code`, { 'cf-connecting-ip': '203.0.113.7' });
    await get(`/p/${token}/code`, { 'cf-connecting-ip': '203.0.113.9' });
    await get(`/p/${token}/code`, { 'cf-connecting-ip': '198.51.100.4' });
    const keys = [...limiter.counts.keys()].filter((k) => k.startsWith('RL_HOLDER_CODE:p:'));
    expect(keys).toHaveLength(2);
    expect(keys.map((k) => limiter.counts.get(k)).sort()).toEqual([1, 2]);
  });

  it('refuses when the link stops being current while the code is minted', async () => {
    const pass = await rollingPass();
    const token = await linkToken(kit.env, pass);
    stale.armed = true;
    stale.calls = 0;
    try {
      const res = await get(`/p/${token}/code`);
      expect(res.status).toBe(404);
      expect(((await res.json()) as { code: string }).code).toBe('HOLDER_CODE_NOT_FOUND');
    } finally {
      stale.armed = false;
    }
    expect((await get(`/p/${token}/code`)).status).toBe(200);
  });

  it('withholds the code of a linked staff badge on /p and still gives it on /me', async () => {
    const pass = await rollingPass(holderEmail);
    const staff = await kit.staff('desk');
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [kit.fx.ids.id(), kit.org.id, staff.id, pass.id, kit.clock.now()],
    );
    expect((await get(`/p/${await linkToken(kit.env, pass)}/code`)).status).toBe(404);
    expect((await get(`/api/v1/me/passes/${pass.id}/code`, holder)).status).toBe(200);
  });

  it('keys the rate limit per token, never by the raw token', async () => {
    const a = await rollingPass();
    const b = await rollingPass();
    const [ta, tb] = [await linkToken(kit.env, a), await linkToken(kit.env, b)];
    limiter.counts.clear();
    await get(`/p/${ta}/code`);
    await get(`/p/${ta}/code`);
    await get(`/p/${tb}/code`);
    const keys = [...limiter.counts.keys()].filter((k) => k.startsWith('RL_HOLDER_CODE:'));
    expect(keys).toHaveLength(2);
    expect(keys.map((k) => limiter.counts.get(k)).sort()).toEqual([1, 2]);
    for (const key of keys) expect(key).not.toContain(ta);
  });

  it('canary: no static scan code, key material or header carries one', async () => {
    const pass = await rollingPass(holderEmail);
    const mint = await mintRolling(kit.ctx, pass, 'W');
    if (!mint) throw new Error('pass does not roll');
    const secrets = [mint.scanCode, mint.value];
    for (const [path, headers] of [
      [`/p/${await linkToken(kit.env, pass)}/code`, {}],
      [`/api/v1/me/passes/${pass.id}/code`, holder],
    ] as const) {
      const res = await get(path, headers);
      const text = [...res.headers].join('\n') + (await res.text());
      for (const secret of secrets) expect(text, path).not.toContain(secret);
    }
  });
});

describe('GET /b/:token/:passId/code', () => {
  async function bundleOf(passes: Pass[]) {
    const res = await app.request(
      `${ORIGIN}/api/v1/bundles`,
      {
        method: 'POST',
        headers: { ...admin, 'content-type': 'application/json' },
        body: JSON.stringify({ orgId: kit.org.id, name: 'Trip', passIds: passes.map((p) => p.id) }),
      },
      kit.env,
    );
    expect(res.status).toBe(201);
    return (((await res.json()) as { url?: string }).url ?? '').split('/b/')[1] ?? '';
  }

  it('serves a rolling member and gives a foreign pass the same 404', async () => {
    const mine = await rollingPass();
    const staffBadge = await rollingPass();
    const stranger = await rollingPass();
    const staff = await kit.staff('door');
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [kit.fx.ids.id(), kit.org.id, staff.id, staffBadge.id, kit.clock.now()],
    );
    const token = await bundleOf([mine, staffBadge]);
    const ok = await get(`/b/${token}/${mine.id}/code`);
    expect(ok.status).toBe(200);
    const mint = await mintRolling(kit.ctx, mine, 'W');
    expect(((await ok.json()) as { svg: string }).svg).toBe(qrSvgOf(mint?.value ?? ''));
    const refused = [
      await get(`/b/${token}/${staffBadge.id}/code`),
      await get(`/b/${token}/${stranger.id}/code`),
      await get(`/b/${token}/no-such/code`),
    ];
    const codes = await Promise.all(
      refused.map(async (r) => ((await r.json()) as { code: string }).code),
    );
    expect(refused.map((r) => r.status)).toEqual([404, 404, 404]);
    expect(new Set(codes)).toEqual(new Set(['HOLDER_CODE_NOT_FOUND']));
    expect(new Set(refused.map(headerSet)).size).toBe(1);
  });

  const live = async (res: Response) => (await res.text()).includes('data-live-img');
  const suspend = (status: string) =>
    run(kit.env.DB, 'UPDATE orgs SET status = ? WHERE id = ?', [status, kit.org.id]);

  it('shows the plain view on /p for a linked badge, the live view otherwise', async () => {
    const plain = await rollingPass(holderEmail);
    const badge = await rollingPass(holderEmail);
    const staff = await kit.staff('desk');
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [kit.fx.ids.id(), kit.org.id, staff.id, badge.id, kit.clock.now()],
    );
    const page = async (pass: Pass) =>
      get(`/p/${await linkToken(kit.env, pass)}/barcode`, { accept: 'text/html' });
    expect(await live(await page(plain))).toBe(true);
    const res = await page(badge);
    expect(res.status).toBe(200);
    expect(await live(res)).toBe(false);
  });

  it('gates the /me and bundle views through the same access check', async () => {
    const pass = await rollingPass(holderEmail);
    const mine = await get(`/api/v1/me/passes/${pass.id}/barcode`, holder);
    expect(await live(mine)).toBe(true);
    const token = await bundleOf([pass]);
    const member = await get(`/b/${token}/${pass.id}/barcode`, { accept: 'text/html' });
    expect(await live(member)).toBe(true);
    const model = { rolling: true };
    const open = await gateLiveView(kit.ctx, pass, model, { withholdLinked: false });
    expect(open).toEqual({ view: { rolling: true }, rolling: true });
    await suspend('suspended');
    try {
      const denied = await gateLiveView(kit.ctx, pass, model, { withholdLinked: false });
      expect(denied).toEqual({ view: { rolling: false }, rolling: true });
    } finally {
      await suspend('active');
    }
  });
});

describe('holderLiveCode', () => {
  it('logs a stable code and never the value when the code cannot be minted', async () => {
    const pass = await rollingPass();
    await run(kit.env.DB, 'UPDATE pass_rolling SET wrapped_dek = iv WHERE pass_id = ?', [pass.id]);
    const lines: string[] = [];
    const log = {
      ...kit.ctx.log,
      error: (event: string, data: object) => lines.push(JSON.stringify([event, data])),
    };
    const err = await holderLiveCode({ ...kit.ctx, log } as typeof kit.ctx, pass, {
      withholdLinked: false,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(500);
    expect(lines.join()).toContain('"code"');
    expect(lines.join()).not.toMatch(/PBR1W/);
  });
});
