import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { recipientKey } from '../delivery/recipient-key.ts';
import {
  isHolderSuppressed,
  liftHolderSuppression,
  suppressHolder,
  suppressionDigest,
} from '../holders/repo-suppressions.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { expireExports } from './export.ts';
import { runErase } from './jobs.ts';

let fake: TenantTestAuth;
let tpl: string;
const db = () => kit.env.DB;
const org = () => kit.org.id;
const who = () => `scrub-${org().slice(-6)}@example.test`;
const other = () => `keep-${org().slice(-6)}@example.test`;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
});

async function erased(passId: (id: string) => Promise<void>, person: string) {
  const pass = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: person });
  await passId(pass.id);
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  const send = (path: string, body: unknown) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}?orgId=${org()}`,
        {
          method: 'POST',
          headers: { ...fake.admin(), 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        kit.env,
      ),
    );
  const made = (await (
    await send('/data-requests', {
      kind: 'erasure',
      contactEmail: person,
      verifiedBy: 'in_person',
      note: 'asked',
    })
  ).json()) as { id: string; rowVersion: number };
  await send(`/data-requests/${made.id}/approve`, { rowVersion: made.rowVersion });
  await runErase(jobCtxOf(kit), made.id);
  return { pass, id: made.id };
}

const count = async (sql: string, ...params: (string | number)[]) =>
  (await first<{ n: number }>(db(), sql, params))?.n ?? -1;

describe('scrub phase', () => {
  it('clears the rows a deleted pass left outside the cascade', async () => {
    const survivor = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: other() });
    const key = `scrub/${org()}/prior.png`;
    await kit.env.BUCKET.put(key, 'x');
    const { pass, id } = await erased(async (pid) => {
      for (const p of [pid, survivor.id]) {
        await run(
          db(),
          'INSERT INTO pass_guest_codes (org_id, mode, code_digest, pass_id, expires_at, created_at) VALUES (?, ?, ?, ?, 9, 1)',
          [org(), 'live', `d-${p}`, p],
        );
        await run(
          db(),
          `INSERT INTO pass_guest_code_seals (pass_id, org_id, mode, code_digest, kek_version, iv, wrapped_dek, ciphertext)
           VALUES (?, ?, 'live', ?, 1, x'00', x'00', x'00')`,
          [p, org(), `d-${p}`],
        );
        await run(db(), 'INSERT INTO revisions (pass_id, at) VALUES (?, 1)', [p]);
        await run(
          db(),
          'INSERT INTO pass_event_pass (pass_id, org_id, event_pass_id) VALUES (?, ?, ?)',
          [p, org(), 'ep'],
        );
      }
      await run(
        db(),
        "INSERT INTO pass_transfer_asset_recoveries (pass_id, kind, slot, prior_key, image_generation, link_generation) VALUES (?, 'image', 's', ?, 1, 1)",
        [pid, key],
      );
    }, who());
    const mine = (t: string, col = 'pass_id') =>
      count(`SELECT count(*) AS n FROM ${t} WHERE ${col} = ?`, pass.id);
    expect(await mine('pass_guest_codes')).toBe(0);
    expect(await mine('pass_guest_code_seals')).toBe(0);
    expect(
      await count('SELECT count(*) AS n FROM pass_guest_code_seals WHERE pass_id = ?', survivor.id),
    ).toBe(1);
    expect(await mine('revisions')).toBe(0);
    expect(await mine('pass_event_pass')).toBe(0);
    expect(await mine('pass_transfer_asset_recoveries')).toBe(0);
    expect(await kit.env.BUCKET.head(key)).toBeNull();
    expect(await mine('pass_guest_codes', 'code_digest')).toBe(0);
    expect(
      await count('SELECT count(*) AS n FROM pass_guest_codes WHERE pass_id = ?', survivor.id),
    ).toBe(1);
    expect(
      await count('SELECT count(*) AS n FROM revisions WHERE pass_id = ?', survivor.id),
    ).toBeGreaterThan(0);
    expect(
      await count('SELECT count(*) AS n FROM pass_event_pass WHERE pass_id = ?', survivor.id),
    ).toBe(1);
    const marks = await first<{ phase: string }>(
      db(),
      'SELECT phase FROM data_request_passes WHERE request_id = ?',
      [id],
    );
    expect(marks?.phase).toBe('scrubbed');
  });

  it("removes the person's rows outside any pass and keeps everyone else's", async () => {
    const digest = await recipientKey(kit.env, who());
    const keep = await recipientKey(kit.env, other());
    const survivor = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: other() });
    const ins = (sql: string, ...p: (string | number | null)[]) => run(db(), sql, p);
    const { id } = await erased(async (pid) => {
      for (const [e, n] of [
        [who(), 'gone'],
        [other(), 'kept'],
      ] as const) {
        await ins(
          'INSERT INTO magic_links (token_hash, email, created_at, expires_at) VALUES (?, ?, 1, 9)',
          `t-${n}-${org()}`,
          e.toUpperCase(),
        );
        await ins(
          "INSERT INTO captured_emails (id, org_id, pass_id, recipient, subject, html, text, created_at) VALUES (?, ?, ?, ?, 's', 'h', 't', 1)",
          `c-${n}-${org()}`,
          org(),
          survivor.id,
          e,
        );
        await ins(
          "INSERT INTO outbox (id, org_id, kind, payload, state, created_at) VALUES (?, ?, 'email', ?, 'sent', 1)",
          `o-${n}-${org()}`,
          org(),
          JSON.stringify({ to: e }),
        );
        await ins(
          "INSERT INTO request_log (id, org_id, mode, request_id, method, path, query, status, duration_ms, at) VALUES (?, ?, 'test', 'r', 'GET', ?, NULL, 200, 1, 1)",
          `l-${n}-${org()}`,
          org(),
          `/x/${e}`,
        );
        await ins(
          "INSERT INTO idempotent_requests (org_id, mode, principal, operation, key, request_hash, body, created_at, expires_at) VALUES (?, 'live', 'p', 'op', ?, 'h', ?, 1, 9)",
          org(),
          `k-${n}`,
          `{"email":"${e}"}`,
        );
      }
      for (const key of [
        `pass-email:live:org:${org()}:to:${digest}`,
        `pass-email:test:org:${org()}:to:${digest}`,
        `pass-email:live:org:${org()}:to:${keep}`,
        `pass-email:live:to:${digest}`,
        `join-email:${digest}`,
      ])
        await ins('INSERT INTO counters (key, window_start, count) VALUES (?, 1, 1)', key);
      void pid;
    }, who());
    const n = (t: string, col: string, v: string) =>
      count(`SELECT count(*) AS n FROM ${t} WHERE ${col} = ?`, v);
    for (const [t, col, f] of [
      ['captured_emails', 'id', (s: string) => `c-${s}-${org()}`],
      ['request_log', 'id', (s: string) => `l-${s}-${org()}`],
    ] as const) {
      expect(await n(t, col, f('gone'))).toBe(0);
      expect(await n(t, col, f('kept'))).toBe(1);
    }
    expect(await n('idempotent_requests', 'key', 'k-gone')).toBe(0);
    expect(await n('idempotent_requests', 'key', 'k-kept')).toBe(1);
    // Only this org's counters for the address go; the platform-wide ones are shared with other orgs.
    expect(await n('counters', 'key', `pass-email:live:org:${org()}:to:${digest}`)).toBe(0);
    expect(await n('counters', 'key', `pass-email:test:org:${org()}:to:${digest}`)).toBe(0);
    expect(await n('counters', 'key', `pass-email:live:org:${org()}:to:${keep}`)).toBe(1);
    expect(await n('counters', 'key', `pass-email:live:to:${digest}`)).toBe(1);
    expect(await n('counters', 'key', `join-email:${digest}`)).toBe(1);
    expect(await n('magic_links', 'token_hash', `t-gone-${org()}`)).toBe(1);
    const sent = await first<{ payload: string }>(db(), 'SELECT payload FROM outbox WHERE id = ?', [
      `o-gone-${org()}`,
    ]);
    expect(sent?.payload).toBe('{}');
    const kept = await first<{ payload: string }>(db(), 'SELECT payload FROM outbox WHERE id = ?', [
      `o-kept-${org()}`,
    ]);
    expect(kept?.payload).toContain(other());
    const req = await first<{ phase: string | null; state: string }>(
      db(),
      'SELECT phase, state FROM data_requests WHERE id = ?',
      [id],
    );
    expect(req?.state).not.toBe('failed');
  });
});

describe('scrub precision and lifetimes', () => {
  it('matches whole addresses only and clears a stuck processing row', async () => {
    const longer = `x${who()}`;
    const { id } = await erased(async () => {
      for (const [n, e] of [
        ['exact', who()],
        ['longer', longer],
      ] as const) {
        await run(
          db(),
          "INSERT INTO captured_emails (id, org_id, pass_id, recipient, subject, html, text, created_at) VALUES (?, ?, NULL, ?, 's', 'h', 't', 1)",
          [`ov-${n}-${org()}`, org(), e],
        );
        await run(
          db(),
          "INSERT INTO outbox (id, org_id, kind, payload, state, created_at, enqueued_at) VALUES (?, ?, 'email', ?, 'processing', 1, 1)",
          [`ob-${n}-${org()}`, org(), JSON.stringify({ to: e })],
        );
      }
    }, who());
    expect(id).toBeTruthy();
    const n = (t: string, k: string) => count(`SELECT count(*) AS n FROM ${t} WHERE id = ?`, k);
    expect(await n('captured_emails', `ov-exact-${org()}`)).toBe(0);
    expect(await n('captured_emails', `ov-longer-${org()}`)).toBe(1);
    const payload = async (k: string) =>
      (await first<{ payload: string }>(db(), 'SELECT payload FROM outbox WHERE id = ?', [k]))
        ?.payload;
    expect(await payload(`ob-exact-${org()}`)).toBe('{}');
    expect(await payload(`ob-longer-${org()}`)).toContain(longer);
  });

  it('keeps suppression per org and lifts it when the person is added on purpose', async () => {
    const e = `lift-${org().slice(-6)}@example.test`;
    expect(await suppressionDigest(kit.env, org(), e)).not.toBe(
      await suppressionDigest(kit.env, `${org()}x`, e),
    );
    const ctx = jobCtxOf(kit);
    await suppressHolder(ctx, org(), e, null);
    expect(await isHolderSuppressed(kit.env, org(), e)).toBe(true);
    expect(await isHolderSuppressed(kit.env, `${org()}x`, e)).toBe(false);
    await liftHolderSuppression(ctx, org(), e);
    expect(await isHolderSuppressed(kit.env, org(), e)).toBe(false);
  });

  it('removes an export file after its week', async () => {
    const key = `exports/${org()}/old.json`;
    await kit.env.BUCKET.put(key, 'x');
    const id = `ex-${org()}`;
    await run(
      db(),
      `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, export_key, created_at, due_at, closed_at, row_version)
       VALUES (?, ?, 'export', 'done', 'sk', 'in_person', ?, 1, 2, 1, 1)`,
      [id, org(), key],
    );
    await expireExports(jobCtxOf(kit));
    expect(await kit.env.BUCKET.head(key)).toBeNull();
    expect(
      await first(db(), 'SELECT 1 AS n FROM data_requests WHERE id = ? AND export_key IS NULL', [
        id,
      ]),
    ).not.toBeNull();
  });
});
