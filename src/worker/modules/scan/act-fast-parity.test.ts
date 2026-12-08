import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { specStats } from './act-spec-reads.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { setupTillKit } from './guard-api-key-test-fixtures.ts';
import { resetGuardCache } from './guard-cache.ts';
import { RACE_REPLAY_READ } from './race-tags.ts';
import { codeOf, key, type ScanKit } from './test-kit.ts';

/*
 * What a request is answered when its authority moves after the guard read it and before its first
 * read or claim. The fast path claims first and a refused claim re-reads the old way, so every row
 * must answer what the request read first (R10, then the claim) answered, and write no scan.
 */
let t: Awaited<ReturnType<typeof setupTillKit>>;
let kit: ScanKit;
let pins = 0;
beforeAll(async () => {
  t = await setupTillKit();
  kit = t.kit;
});

type Change = (db: D1Database) => Promise<unknown>;
interface Ready {
  headers: Record<string, string>;
  scope?: Record<string, unknown>;
  /** A till's key resolves through the store the till kit mounts. */
  till?: boolean;
  /** The row write that lands, or none when the clock moves instead. */
  change?: Change;
  /** The clock moves this far once the guard has admitted the key. */
  jump?: number;
  /** The key already scanned: the change lands before the replay's final read, after its claim grant held. */
  replay?: boolean;
  /** Undo what a later case would feel (the org is shared). */
  restore?: Change;
}

const sql =
  (text: string, params: (string | number | null)[] = []): Change =>
  (db) =>
    run(db, text, params);
const suspendOrg = (): Pick<Ready, 'change' | 'restore'> => ({
  change: sql("UPDATE orgs SET status = 'suspended' WHERE id = ?", [kit.org.id]),
  restore: sql("UPDATE orgs SET status = 'active' WHERE id = ?", [kit.org.id]),
});

const device = (options: Parameters<ScanKit['scanner']>[0] = {}) =>
  kit.scanner({ templateIds: [t.templateId], ...options });

async function deviceCase(change: (id: string) => Change): Promise<Ready> {
  const s = await device();
  return { headers: s.headers, change: change(s.id) };
}
async function staffCase(change: (id: string, staffId: string) => Change): Promise<Ready> {
  const s = await device({ settings: { staffSignIn: true } });
  // Two staff with one PIN are both told to reset it.
  pins += 1;
  const person = await makeScanStaff(kit.fx, {
    orgId: kit.org.id,
    role: 'door',
    pin: String(400_000 + pins * 37),
  });
  const signIn = await kit.post(s.headers, '/staff', { staffId: person.id, pin: person.pin });
  expect(signIn.status).toBe(200);
  return { headers: s.headers, change: change(s.id, person.id) };
}
/** An admin session acting through a managed scanner. */
async function adminCase(change: (id: string) => Change): Promise<Ready> {
  const s = await device();
  await run(
    kit.env.DB,
    `INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id)
     VALUES (?, ?, 'live', 1, 'admin-1')`,
    [s.id, kit.org.id],
  );
  return {
    headers: kit.admin(),
    scope: { orgId: kit.org.id, setupId: s.id, templateIds: [t.templateId], timeZone: 'UTC' },
    change: change(s.id),
  };
}
/** A till: an API key bound to a terminal. */
async function tillCase(
  change: (keyId: string, terminalId: string) => Change,
  expiresIn = 3_600_000,
): Promise<Ready> {
  const k = await t.till({ expiresAt: kit.clock.now() + expiresIn });
  return { headers: k.headers, till: true, change: change(k.apiKey.id, k.terminal.id) };
}

const none: Change = async () => undefined;
const zone = (id: string) =>
  sql("UPDATE scanners SET time_zone = 'Europe/Paris' WHERE id = ?", [id]);
const secret = (id: string) =>
  sql("UPDATE scanners SET csrf_secret = 'rotated' WHERE id = ?", [id]);
const token = (id: string) => sql("UPDATE scanners SET token_hash = 'rotated' WHERE id = ?", [id]);
const revoke = (id: string) => sql('UPDATE scanners SET revoked_at = 1 WHERE id = ?', [id]);

/** Each cause, how to set it up, and what main answers for it (`status code`). */
const CASES: [name: string, setup: () => Promise<Ready>, main: string, warm?: string][] = [
  ['device: configuration changed', () => deviceCase(zone), '409 SCAN_CONFIG_CHANGED', '200 ok'],
  [
    'device: credential rotated',
    () => deviceCase(token),
    '401 SCANNER_REPAIR',
    '401 SCANNER_UNAUTHENTICATED',
  ],
  ['device: csrf secret rotated', () => deviceCase(secret), '401 SCANNER_REPAIR', '403 CSRF_TOKEN'],
  // The grant held, so the guard cache did not cause it: no guard re-run, the credential refusal stands.
  [
    'device: csrf secret rotated at the replay final read',
    async () => ({ ...(await deviceCase(secret)), replay: true }),
    '401 SCANNER_REPAIR',
  ],
  ['device: revoked', () => deviceCase(revoke), '401 SCANNER_REPAIR', '401 SCANNER_REVOKED'],
  [
    'device: org suspended',
    async () => ({ ...(await deviceCase(() => none)), ...suspendOrg() }),
    '403 ORG_ACCESS_CHANGED',
    '403 ORG_INACTIVE',
  ],
  [
    'staff: idle expiry',
    () => staffCase((id) => sql('UPDATE scanners SET staff_seen_at = 0 WHERE id = ?', [id])),
    '200 refused',
  ],
  [
    'staff: role changed',
    () => staffCase((_id, who) => sql("UPDATE scan_staff SET role = 'desk' WHERE id = ?", [who])),
    '409 SCAN_STAFF_CHANGED',
  ],
  [
    'staff: disabled',
    () => staffCase((_id, who) => sql('UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [who])),
    '409 SCAN_STAFF_CHANGED',
  ],
  // Main answers these 200 when the change lands before its first read and 403 after it; the fast
  // path has one window and answers the refusal, never a scan.
  ['admin: csrf secret rotated', () => adminCase(secret), '403 ACTOR_CHANGED'],
  ['admin: credential rotated', () => adminCase(token), '403 ACTOR_CHANGED'],
  ['admin: configuration changed', () => adminCase(zone), '409 SCAN_CONFIG_CHANGED'],
  [
    'admin: org suspended',
    async () => ({ ...(await adminCase(() => none)), ...suspendOrg() }),
    '403 ORG_ACCESS_CHANGED',
  ],
  [
    'key: revoked',
    () =>
      tillCase((id) =>
        sql('UPDATE api_keys SET revoked_at = ? WHERE id = ?', [kit.clock.now(), id]),
      ),
    '401 INVALID_API_KEY',
  ],
  [
    'key: terminal revoked',
    () => tillCase((_id, terminal) => revoke(terminal)),
    '401 SCANNER_REPAIR',
  ],
  [
    'key: org suspended',
    async () => ({ ...(await tillCase(() => none)), ...suspendOrg() }),
    '403 ORG_ACCESS_CHANGED',
  ],
  [
    'key: expires after the guard read it',
    async () => ({ ...(await tillCase(() => none, 60_000)), jump: 120_000 }),
    '401 INVALID_API_KEY',
  ],
];

/** Move the clock when the guard has finished with the key: the next read it makes is the org's revision. */
function jumpAfterKey<T>(by: number, call: () => Promise<T>): Promise<T> {
  const real = kit.env.DB;
  let jumped = false;
  Object.assign(kit.env, {
    DB: new Proxy(real, {
      get(target, prop) {
        if (prop === 'prepare')
          return (text: string) => {
            const readsRevision = text.includes('SELECT access_revision FROM orgs WHERE id = ?'); // sql-shape
            if (!jumped && readsRevision) {
              jumped = true;
              kit.clock.advance(by);
            }
            return target.prepare(text);
          };
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  });
  return call()
    .then((result) => {
      expect(jumped).toBe(true);
      return result;
    })
    .finally(() => Object.assign(kit.env, { DB: real }));
}

async function answer(ready: Ready, passCode: ReturnType<typeof codeOf>, warm: boolean) {
  const body = {
    ...(ready.scope ? { scope: ready.scope } : {}),
    input: passCode,
    clientTs: kit.clock.now(),
    idempotencyKey: key(),
    actionId: 'check_in',
  };
  const send = () =>
    ready.till
      ? t.call(ready.headers, '/actions', body)
      : kit.post(ready.headers, '/actions', body);
  // A first admitted request fills the guard cache, so the raced one is served from it.
  if (warm) {
    const first = await kit.scanPass(t.templateId);
    const warmBody = { ...body, input: codeOf(first), idempotencyKey: key() };
    await (ready.till
      ? t.call(ready.headers, '/actions', warmBody)
      : kit.post(ready.headers, '/actions', warmBody));
  }
  const replayRead = 'l.data=? AND l.at=?';
  if (ready.replay) {
    expect((await send()).status).toBe(200);
    if (!warm) resetGuardCache();
  }
  let res: Response;
  if (ready.jump !== undefined) res = await jumpAfterKey(ready.jump, send);
  else {
    const change = ready.change ?? none;
    const raced = await beforeBatch(
      kit.env,
      ready.replay ? replayRead : RACE_REPLAY_READ,
      async (db) => void (await change(db)),
      send,
    );
    expect(raced.fired).toBe(true);
    res = raced.result;
  }
  const json = (await res.json()) as { code?: string; kind?: string };
  // An answered scan names its kind; `code` there is how the door read the credential (LC1), not a refusal code.
  return `${res.status} ${res.ok ? json.kind : json.code}`;
}

describe.each([false, true])(
  'a change after the guard is answered as the read-first path answers it (warm cache: %s)',
  (warm) => {
    // A warm device row is answered by the guard re-run, which reads afresh: what a request arriving just after the change gets.
    const rows = CASES.map(
      ([name, setup, main, warmAnswer]) =>
        [name, setup, warm ? (warmAnswer ?? main) : main] as const,
    );
    it.each(rows)('%s', async (name, setup, main) => {
      const pass = await kit.scanPass(t.templateId);
      const ready = await setup();
      const before = { ...specStats };
      const shown = await answer(ready, codeOf(pass), warm);
      await ready.restore?.(kit.env.DB);
      expect([name, shown]).toEqual([name, main]);
      // An answer of the read-first path needs no second look: its speculative reads were used.
      if (shown.startsWith('200 ok') && !ready.replay && ready.jump === undefined) {
        expect(specStats.miss - before.miss, name).toBe(0);
        expect(specStats.hit - before.hit, name).toBeGreaterThanOrEqual(1);
      }
      // A warm configuration change is answered by a real scan under the new configuration.
      if (shown.startsWith('200 ok') || ready.replay) return;
      expect(
        await first(kit.env.DB, "SELECT 1 FROM scans WHERE pass_id = ? AND state = 'done'", [
          pass.id,
        ]),
      ).toBeNull();
      expect(
        await first(
          kit.env.DB,
          "SELECT 1 FROM pass_events WHERE pass_id = ? AND kind LIKE 'scan.%'",
          [pass.id],
        ),
      ).toBeNull();
    });
  },
);
