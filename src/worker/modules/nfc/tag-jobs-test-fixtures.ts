import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { TagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { enrollFixture } from '../scan/tags-enroll-test-fixtures.ts';
import { grantScanMembership } from '../scan/test-kit.ts';

const ORIGIN = 'https://wallet.test';
const DAY = 86_400_000;

export const SOURCE = {
  source: 'builtin',
  transport: 'nfc',
  tiers: ['basic', 'link'],
  lockable: true,
  program: true,
  holdVerified: true,
} as const;

/** The enrollment fixture plus the people, keys and devices a tag job needs. */
export async function jobFixture() {
  const f = await enrollFixture();
  const app = createApp({
    stores: (env) => createAuthStores(env, f.kit.clock),
    clock: f.kit.clock,
  });
  const db = f.kit.env.DB;

  async function memberOf(roles: Parameters<typeof grantScanMembership>[3]) {
    return f.member(f.kit.org.id, roles);
  }
  const manager = await memberOf(['manager']);
  const orgAdmin = await memberOf(['org_admin']);
  /** A platform admin who is also a manager of the org: only the admin role (not the membership) may lock for good. */
  const platformUser = await makeUser(f.kit.fx);
  await grantScanMembership(f.kit.fx, f.kit.org.id, platformUser.id, ['manager']);
  const platformAdmin = {
    headers: (await makeSession(f.kit.fx, { userId: platformUser.id, roles: ['admin'] })).headers,
  };

  const key = (scopes: string[], over: Parameters<typeof makeApiKey>[1] = {}) =>
    makeApiKey(f.kit.fx, {
      orgId: f.kit.org.id,
      scopes,
      mode: 'live',
      expiresAt: f.kit.clock.now() + 30 * DAY,
      ...over,
    });

  async function req(
    headers: Record<string, string>,
    method: string,
    path: string,
    body?: unknown,
    mode = 'live',
  ) {
    const res = await app.request(
      `${ORIGIN}/api/v1${path}`,
      {
        method,
        headers: {
          ...headers,
          ...(headers.authorization || headers['x-api-key'] ? {} : { origin: ORIGIN }),
          'x-passbook-mode': mode,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      f.kit.env,
    );
    const text = await res.text();
    return {
      status: res.status,
      body: (text ? JSON.parse(text) : null) as Record<string, unknown>,
    };
  }
  const nfc = (h: Record<string, string>, m: string, p: string, b?: unknown, mode?: string) =>
    req(h, m, `/nfc${p}`, b, mode);
  const scan = (s: { headers: Record<string, string> }, m: string, p: string, b?: unknown) =>
    req(s.headers, m, `/scan${p}`, b);

  /** A scan device that reported what it writes, with an open socket unless `online` is false. */
  async function device(
    over: { online?: boolean; report?: boolean; sources?: object[]; tags?: object } = {},
  ) {
    const scanner = await f.device('desk', over.tags ? { tags: over.tags } : {});
    if (over.report !== false) {
      const r = await scan(scanner, 'PUT', '/tag-devices/me', {
        tagWrite: { sources: over.sources ?? [SOURCE] },
      });
      if (r.status !== 200) throw new Error(`report ${r.status} ${JSON.stringify(r.body)}`);
    }
    const socket = over.online === false ? null : await f.connect(scanner.id);
    return { scanner, socket };
  }

  const pass = async (over?: Parameters<typeof f.pass>[0]) => (await f.pass(over)).pass;
  let seq = 0;
  /** A tag of the org, for a rekey job. */
  async function tag(mode: 'live' | 'test' = 'live', orgId = f.kit.org.id) {
    const id = f.kit.fx.ids.id();
    const ref = (++seq).toString(16).padStart(2, '0').repeat(32).slice(0, 64);
    await run(
      db,
      `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES (?, ?, ?, ?, 'sun', ?, ?)`,
      [id, orgId, mode, ref, ref.slice(0, 4).toUpperCase(), f.kit.clock.now()],
    );
    return id;
  }
  const create = (h: Record<string, string>, body: object, mode?: string) =>
    nfc(h, 'POST', `/tag-jobs?orgId=${f.kit.org.id}`, body, mode);
  const jobOf = async (id: string) =>
    first<Record<string, unknown>>(db, 'SELECT * FROM nfc_tag_jobs WHERE id = ?', [id]);
  const advance = (ms: number) => f.kit.clock.advance(ms);
  const stateOf = async (id: string) => (await jobOf(id))?.state as TagJob['state'];

  return {
    ...f,
    app,
    manager,
    orgAdmin,
    platformAdmin,
    key,
    req,
    nfc,
    scan,
    device,
    pass,
    tag,
    create,
    jobOf,
    stateOf,
    advance,
    first: <T>(sql: string, params: (string | number | null)[] = []) => first<T>(db, sql, params),
    count: async (table: string, column: string, value: string) =>
      (
        await first<{ n: number }>(db, `SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`, [
          value,
        ])
      )?.n ?? 0,
    run: (sql: string, params: (string | number | null)[] = []) => run(db, sql, params),
  };
}
export type JobFixture = Awaited<ReturnType<typeof jobFixture>>;
