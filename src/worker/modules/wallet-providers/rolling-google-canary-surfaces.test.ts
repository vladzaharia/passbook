// BL15 T1 canary, end to end: a known seed, then issue, sync, offer, the save JWT, pass detail, /me detail,
// audit, events, stored rows and logs. No seed, master, handle reference or non-G key appears anywhere, and
// the G key appears only in the body of the Google object write.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { deriveHandle, deriveTotpKey, type RollingChannel } from '../../../shared/rolling-code.ts';
import { createApp } from '../../app.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { readRollingSealed } from '../passes/repo-rolling.ts';
import { rollingMaster } from '../passes/rolling-keys.ts';
import { fixture, mock, restore, tokenOf } from './google-runtime-test-fixtures.ts';
import { issueWalletOffer, listWalletOffers } from './offers.ts';
import { seedRolling } from './rolling-google-test-fixtures.ts';
import { drainWalletProviderSync } from './sync.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
  vi.unstubAllGlobals();
});

const ORIGIN = 'https://wallet.test';
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const forms = (b: Uint8Array) => [
  hex(b),
  hex(b).toUpperCase(),
  b64(b),
  b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
];

describe('rolling Google canary across every surface', () => {
  it('leaks no seed, master, handle reference or non-G key, and the G key only to Google', async () => {
    const { f } = await fixture(undefined, { enrolled: false });
    const { kit } = f;
    const logs: unknown[] = [];
    const sink = (...a: unknown[]) => logs.push(a);
    const log = { info: sink, warn: sink, error: sink, debug: sink, child: () => log } as never;
    const ctx = { ...kit.ctx, log } as typeof kit.ctx;
    const jobCtx = { ...jobCtxOf(kit), log } as ReturnType<typeof jobCtxOf>;

    const pass = await seedRolling(kit, f.pass.id);
    const row = await readRollingSealed(kit.env.DB, pass.orgId, pass.mode, pass.id);
    if (!row) throw new Error('seed missing');
    const seed = await decryptSecretText(
      await loadKekRing(kit.env),
      row.envelope,
      credentialAad(pass.id, pass.orgId, 'pass-rolling-seed.v1'),
    );
    const master = await rollingMaster(kit.env, row.keyVersion);
    const key = (c: RollingChannel) => deriveTotpKey(master, pass.id, seed, c);
    const handle = await deriveHandle(master, pass.id, seed);
    const ref = await first<{ handle_ref: string }>(
      kit.env.DB,
      'SELECT handle_ref FROM pass_rolling WHERE pass_id = ?',
      [pass.id],
    );
    const secrets = [
      seed,
      ref?.handle_ref ?? '',
      ref?.handle_ref.replace(/^h1:/, '') ?? '',
      ...forms(master),
      ...(
        await Promise.all((['S', 'A', 'W'] as const).map(async (c) => forms(await key(c))))
      ).flat(),
    ];
    const gForms = forms(await key('G'));

    const token = await tokenOf(f);
    const [offer] = await listWalletOffers(ctx, pass.id);
    const href = await issueWalletOffer(ctx, token, 'google');
    const saved = await fetch(String(href));
    await drainWalletProviderSync(jobCtx);

    const user = await makeUser(kit.fx);
    // Holder moves are fenced by transfer triggers; this test's own database lifts them to own the pass as the session user.
    const fences = await all<{ name: string }>(
      kit.env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'passes' AND (name LIKE '%transfer%' OR name LIKE '%holder%' OR name LIKE '%owner%')",
    );
    for (const t of fences) await run(kit.env.DB, `DROP TRIGGER IF EXISTS ${t.name}`);
    await run(kit.env.DB, 'UPDATE passes SET holder_email = ?, owner_user_id = ? WHERE id = ?', [
      user.primaryEmail,
      user.id,
      pass.id,
    ]);
    await grantKitMembership(kit as never, kit.org.id, user.id, ['org_admin']);
    const headers = (await makeSession(kit.fx, { userId: user.id })).headers;
    const app = createApp({
      stores: { ...fakeAuth(ORIGIN).stores, sessions: createSessionStore(kit.env, kit.clock) },
      clock: kit.clock,
    });
    const get = async (path: string) => {
      const res = await app.request(`${ORIGIN}${path}`, { headers }, kit.env);
      expect(res.status).toBe(200);
      return res.text();
    };
    const surfaces: Record<string, string> = {
      offer: JSON.stringify(offer),
      issue: JSON.stringify(href) + saved.url,
      passDetail: await get(`/api/v1/passes/${pass.id}`),
      meDetail: await get(`/api/v1/me/passes/${pass.id}`),
      jwt: JSON.stringify(mock.saves),
      logs: JSON.stringify(logs),
    };
    for (const t of ['audit_log', 'pass_events']) {
      surfaces[t] = JSON.stringify(await all(kit.env.DB, `SELECT * FROM ${t}`));
    }
    const tables = await all<{ name: string }>(
      kit.env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'wallet_provider%'",
    );
    for (const { name } of tables) {
      surfaces[name] = JSON.stringify(await all(kit.env.DB, `SELECT * FROM ${name}`)).replace(
        /\{"type":"Buffer"[^}]*\}/g,
        '',
      );
    }

    for (const [name, text] of Object.entries(surfaces)) {
      for (const secret of [...secrets, ...gForms]) {
        if (secret) expect(text.includes(secret), `${name} leaks key material`).toBe(false);
      }
    }
    // The handle may appear only inside the pattern the phone computes from.
    for (const [name, text] of Object.entries(surfaces)) {
      for (const at of text.split(handle).slice(0, -1)) {
        expect(at.endsWith('PBR1G'), `${name} shows a bare handle`).toBe(true);
      }
    }
    // The G key reached Google, in the object write only.
    const writes = mock.requests.filter((r) => r.method !== 'GET');
    const withKey = writes.filter((r) =>
      gForms.some((g) => JSON.stringify(r.body ?? '').includes(g)),
    );
    expect(withKey.length).toBeGreaterThan(0);
    for (const r of withKey) expect(r.path).toMatch(/genericObject|Object/);
    for (const r of mock.requests.filter((x) => !withKey.includes(x))) {
      for (const secret of [...secrets, ...gForms]) {
        expect(JSON.stringify(r).includes(secret)).toBe(false);
      }
    }
  });
});
