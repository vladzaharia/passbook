import { beforeEach } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { all, run } from '../../platform/db.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { hashBadgePin } from '../scan/staff-pin-hash.ts';
import { codeOf, key, ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

export interface MenuKit {
  kit: ScanKit;
  fake: ReturnType<typeof fakeAuth>;
  app: ReturnType<typeof createApp>;
  templateId: string;
}

/** A kit, an app with the real scanner store, and a template that checks people in. */
export function menuKit(): () => MenuKit {
  const state = {} as MenuKit;
  beforeEach(async () => {
    state.kit = await setupScanKit();
    const fake = fakeAuth(ORIGIN);
    fake.bindSessions(state.kit.env.DB, state.kit.clock);
    state.fake = fake;
    state.app = createApp({
      stores: { ...fake.stores, scanners: createScannerStore(state.kit.env, state.kit.clock) },
      clock: state.kit.clock,
    });
    state.templateId = await state.kit.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
  });
  return () => state;
}

export const send = (
  m: MenuKit,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) =>
  Promise.resolve(
    m.app.request(
      `${ORIGIN}/api/v1/scan${path}`,
      {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
      },
      m.kit.env,
    ),
  );

export const codeFrom = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string; reason?: string }).code;

/** A kiosk with a staff member signed in at the given role, seen a second ago. */
export async function boundKiosk(
  m: MenuKit,
  role: 'door' | 'desk' | 'manager',
  kiosk: Parameters<typeof pairKiosk>[2] = {},
  settings: Record<string, unknown> = {},
  withBadgePin = true,
) {
  const staff = await m.kit.staff(role);
  if (role === 'manager' && withBadgePin)
    await run(
      m.kit.env.DB,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = ? WHERE id = ?',
      [
        await hashBadgePin(m.kit.env, staff.id, staff.pin, macKeyVersion(m.kit.env)),
        macKeyVersion(m.kit.env),
        staff.id,
      ],
    );
  const k = await pairKiosk(m.kit, m.templateId, kiosk, {
    staffId: staff.id,
    staffSeenAt: m.kit.clock.now() - 1_000,
    settings: { staffSignIn: true, letInAgain: 'anyone', ...settings },
  });
  return { staff, k };
}

/**
 * A kiosk's own refusal, signed by the kiosk: until the kiosk scan route lands (K2c) the guest's two
 * scans go through the scanner route with the device briefly a scanner, then it is a kiosk again.
 */
export async function giveRefusal(
  m: MenuKit,
  kiosk: { id: string; headers: Record<string, string> },
) {
  const pass = await m.kit.scanPass(m.templateId);
  const role = (to: string) =>
    run(m.kit.env.DB, 'UPDATE scanners SET device_role = ? WHERE id = ?', [to, kiosk.id]);
  await role('scan');
  try {
    const post = () =>
      m.kit.post(kiosk.headers, '/actions', {
        input: codeOf(pass),
        clientTs: m.kit.clock.now(),
        idempotencyKey: key(),
        actionId: 'enter',
      });
    const first = await post();
    if (first.status !== 200) throw new Error(`first scan ${first.status} ${await first.text()}`);
    const res = await post();
    if (res.status !== 200) throw new Error(`second scan ${res.status} ${await res.text()}`);
    const heads = (await res.json()) as { kind: string; scanId?: string };
    return { scanId: heads.scanId ?? '', pass, kind: heads.kind };
  } finally {
    await role('kiosk');
  }
}

export const auditsOf = (m: MenuKit, action: string) =>
  all<{ actor_id: string; detail: string }>(
    m.kit.env.DB,
    'SELECT actor_id, detail FROM audit_log WHERE action = ?',
    [action],
  );

/** Run `change` once, just before the first batch that holds a statement whose SQL has `fragment`. */
export async function atCommit<T>(
  m: MenuKit,
  fragment: string,
  change: (db: D1Database) => Promise<void>,
  work: () => Promise<T>,
): Promise<T> {
  const env = m.kit.env;
  const real = env.DB;
  const marked = new WeakSet<D1PreparedStatement>();
  let fired = false;
  const db = new Proxy(real, {
    get(target, prop) {
      if (prop === 'prepare')
        return (sql: string) => {
          const prepared = target.prepare(sql);
          if (!sql.includes(fragment)) return prepared;
          return new Proxy(prepared, {
            get(statement, member) {
              if (member === 'bind')
                return (...params: unknown[]) => {
                  const bound = statement.bind(...params);
                  marked.add(bound);
                  return bound;
                };
              const value = Reflect.get(statement, member, statement);
              return typeof value === 'function' ? value.bind(statement) : value;
            },
          });
        };
      if (prop === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (!fired && statements.some((s) => marked.has(s))) {
            fired = true;
            await change(real);
          }
          return target.batch(statements);
        };
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  Object.assign(env, { DB: db });
  try {
    const result = await work();
    if (!fired) throw new Error('the commit never ran');
    return result;
  } finally {
    Object.assign(env, { DB: real });
  }
}
