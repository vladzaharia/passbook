import { vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { createScannerStore } from './auth-store.ts';
import { resolveKit } from './badge-resolve-test-fixtures.ts';
import { getScanner } from './repo-device.ts';
import { hashBadgePin } from './staff-pin-hash.ts';
import { codeOf, key, ORIGIN } from './test-kit.ts';

const executionCtx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

export interface FlowBound {
  staff_id: string | null;
  staff_since: number | null;
  staff_via: string | null;
  staff_badge_id: string | null;
  staff_level: string | null;
  staff_step_level: string | null;
  staff_step_seen_at: number | null;
  staff_until: number | null;
  staff_badge_credential_generation: number | null;
  staff_badge_lifecycle_generation: number | null;
}

/** The resolve kit plus a paired Staff device, the three badge routes and the helpers the flow tests share. */
export async function flowKit() {
  const rk = await resolveKit();
  const { kit, db } = rk;
  const event = await kit.event({ mode: 'live', templateIds: [rk.templateId] });

  const device = async (over: Parameters<typeof kit.scanner>[0] = {}) => {
    const s = await kit.scanner({
      mode: 'live',
      eventId: event.id,
      settings: { staffSignIn: true },
      ...over,
    });
    return { id: s.id, headers: s.headers };
  };
  type Device = Awaited<ReturnType<typeof device>>;

  const setting = (key: string, value: unknown, orgId = kit.org.id) =>
    run(
      db,
      `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1)
       ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
      [`org:${orgId}`, key, JSON.stringify(value)],
    );
  const policy = async (signIn: 'low' | 'medium' | 'high', enabled = true) => {
    await setting('scan.badges.enabled', enabled);
    await setting('scan.levels.signIn', signIn);
  };

  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  const send = (d: Device, method: string, path: string, payload?: unknown) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1/scan${path}`,
        {
          method,
          headers:
            payload === undefined
              ? d.headers
              : { ...d.headers, 'content-type': 'application/json' },
          ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        },
        kit.env,
        executionCtx,
      ),
    );
  const post = (d: Device, path: string, payload: unknown) => send(d, 'POST', path, payload);
  const badge = (d: Device, read: unknown) => post(d, '/staff/badge', { read });
  const badgePin = (d: Device, challenge: string, pin: string) =>
    post(d, '/staff/badge/pin', { challenge, pin });
  const stepUp = (d: Device, payload: unknown) => post(d, '/staff/step-up', payload);
  const session = (d: Device) => send(d, 'GET', '/session');
  /** A poll: any read. The staff idle clock may move; a step-up's never does. */
  const poll = (d: Device) => send(d, 'GET', '/help');
  /** A write by the person that succeeds: the one thing that extends a step-up. */
  const act = (d: Device) => post(d, '/lookup', { q: 'example' });
  /** A scan act on a fresh pass; `key` repeats a request, `actionId` 'auto' is a camera read. */
  const scanAct = async (
    d: Device,
    over: {
      actionId?: string;
      key?: string;
      approval?: unknown;
      pass?: Awaited<ReturnType<typeof kit.scanPass>>;
    } = {},
  ) => {
    const pass = over.pass ?? (await kit.scanPass(rk.templateId));
    return post(d, '/actions', {
      idempotencyKey: over.key ?? key(),
      input: codeOf(pass),
      clientTs: kit.clock.now(),
      actionId: over.actionId ?? 'check_in',
      ...(over.approval === undefined ? {} : { approval: over.approval }),
    });
  };
  /** A gesture the handler refuses (400): it extends nothing. */
  const badAct = (d: Device) => post(d, '/actions', {});
  /** The scanner's own 15 s resend of a draft: no gesture, whatever the answer. */
  const draft = (d: Device) =>
    send(d, 'PUT', '/draft', { ref: kit.fx.ids.id(), actionId: 'add', amount: 5 });
  const signOut = (d: Device) => send(d, 'DELETE', '/staff');

  const bound = async (d: Device): Promise<FlowBound> => {
    const row = await first<FlowBound>(
      db,
      `SELECT staff_id, staff_since, staff_via, staff_badge_id, staff_level, staff_step_level,
              staff_step_seen_at, staff_until, staff_badge_credential_generation,
              staff_badge_lifecycle_generation FROM scanners WHERE id = ?`,
      [d.id],
    );
    if (!row) throw new Error('No scanner.');
    return row;
  };
  const scannerRow = async (d: Device) => {
    const row = await getScanner(db, d.id);
    if (!row) throw new Error('No scanner.');
    return row;
  };

  /** Sets a personal badge PIN; `macVersion` defaults to the current root. */
  const setPin = async (staffId: string, pin: string, macVersion = macKeyVersion(kit.env)) => {
    const hash = await hashBadgePin(kit.env, staffId, pin, macVersion);
    await run(
      db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = ? WHERE id = ?',
      [hash, macVersion, staffId],
    );
    return hash;
  };

  /** A pass linked to a fresh manager; a PIN when asked. */
  const person = async (pin?: string) => {
    const { pass, staffId } = await rk.linked();
    if (pin) await setPin(staffId, pin);
    return {
      pass,
      staffId,
      read: { code: pass.scanCode ?? '', method: 'camera' as const },
    };
  };

  const body = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T;

  /** Every console line written while `fn` runs. */
  const logged = async (fn: () => Promise<void>): Promise<string[]> => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      await fn();
      return spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' ')));
    } finally {
      for (const s of spies) s.mockRestore();
    }
  };

  const challengeRows = (where = '1 = 1', params: (string | number)[] = []) =>
    rk.countOf('scan_badge_challenges', where, params);

  return {
    ...rk,
    event,
    device,
    setting,
    policy,
    post,
    badge,
    badgePin,
    stepUp,
    session,
    poll,
    act,
    badAct,
    scanAct,
    app,
    draft,
    signOut,
    bound,
    scannerRow,
    setPin,
    person,
    body,
    logged,
    challengeRows,
  };
}

export type FlowKit = Awaited<ReturnType<typeof flowKit>>;
