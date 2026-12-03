import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { recipientKey } from '../delivery/recipient-key.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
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
      await ins(
        'INSERT INTO counters (key, window_start, count) VALUES (?, 1, 1)',
        `join-email:${digest}`,
      );
      await ins(
        'INSERT INTO counters (key, window_start, count) VALUES (?, 1, 1)',
        `join-email:${keep}`,
      );
      void pid;
    }, who());
    const n = (t: string, col: string, v: string) =>
      count(`SELECT count(*) AS n FROM ${t} WHERE ${col} = ?`, v);
    for (const [t, col, f] of [
      ['magic_links', 'token_hash', (s: string) => `t-${s}-${org()}`],
      ['captured_emails', 'id', (s: string) => `c-${s}-${org()}`],
      ['request_log', 'id', (s: string) => `l-${s}-${org()}`],
    ] as const) {
      expect(await n(t, col, f('gone'))).toBe(0);
      expect(await n(t, col, f('kept'))).toBe(1);
    }
    expect(await n('idempotent_requests', 'key', 'k-gone')).toBe(0);
    expect(await n('idempotent_requests', 'key', 'k-kept')).toBe(1);
    expect(await n('counters', 'key', `join-email:${digest}`)).toBe(0);
    expect(await n('counters', 'key', `join-email:${keep}`)).toBe(1);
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
