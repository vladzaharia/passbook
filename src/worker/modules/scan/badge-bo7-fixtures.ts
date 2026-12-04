import { recordAudit } from '../audit/service.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { insertEventStmt } from '../events/repo.ts';
import { badgeSignInEventStmt } from '../events/repo-badge-sign-in.ts';
import { type NeverKit, neverKit } from './badge-setup-never-test-fixtures.ts';
import { ORIGIN } from './test-kit.ts';

export type Mode = 'live' | 'test';

/** The never-kit with mode-aware requests, API keys, and writers for the facts onboarding state reads. */
export async function bo7Kit() {
  const k: NeverKit = await neverKit();
  k.fake.bindApiKeys(k.b.kit.env, k.b.kit.clock);
  const orgId = k.b.kit.org.id;
  const db = k.b.db;

  const session = (mode: Mode = 'live') =>
    k.fake.session({ userId: k.adminId, roles: ['user'], authTime: k.now(), mode });
  /** A request to `/api/v1/<path>` with exactly these headers (no session unless given). */
  const req = (headers: Record<string, string>, method: string, path: string, body?: unknown) =>
    k.app.request(
      `${ORIGIN}/api/v1/${path}`,
      {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      k.b.kit.env,
    );
  const q = (path: string) => `${path}${path.includes('?') ? '&' : '?'}orgId=${orgId}`;
  /** A staff-scoped admin call as a session in `mode`. */
  const asSession = (mode: Mode, method: string, sub: string, body?: unknown) =>
    req(session(mode), method, q(`scan-staff/${k.staffId}/${sub}`), body);
  const asKey = (
    scopes: string[],
    method: string,
    sub: string,
    options: { mode?: Mode; body?: unknown } = {},
  ) =>
    req(
      k.fake.apiKey({
        orgId,
        scopes: scopes as never,
        mode: options.mode ?? 'live',
      }),
      method,
      `scan-staff/${k.staffId}/${sub}`,
      options.body,
    );

  /** A Test badge for this person on a fresh Test pass. */
  const testBadge = async (id = `tb-${k.b.kit.fx.ids.id()}`) => {
    const pass = await k.b.pass({ mode: 'test' });
    const res = await k.b.link(k.staffId, pass.id, { mode: 'test', id });
    if (!res.ok) throw new Error('Test link refused.');
    return { id, passId: pass.id };
  };

  const googleSave = (passId: string, mode: Mode = 'live') =>
    db.batch([
      insertEventStmt(db, {
        id: `g-${passId}`,
        org_id: orgId,
        pass_id: passId,
        mode,
        kind: 'wallet.saved',
        device: null,
        actor_type: 'system',
        actor_id: null,
        data: JSON.stringify({ provider: 'google' }),
        at: k.now(),
      }),
    ]);
  /** A second Live badge for this person, on a fresh Live pass. */
  const liveBadge = async (id = `lb-${k.b.kit.fx.ids.id()}`) => {
    const pass = await k.b.pass({});
    const res = await k.b.link(k.staffId, pass.id, { id });
    if (!res.ok) throw new Error('Live link refused.');
    return { id, passId: pass.id };
  };
  const firstSignIn = (passId: string, badgeId: string, mode: Mode = 'live') =>
    db.batch([
      badgeSignInEventStmt(db, { id: `si-${badgeId}`, orgId, passId, mode, badgeId, at: k.now() }),
    ]);
  const audit = (action: string, badgeId: string) =>
    recordAudit(jobCtxOf(k.b.kit), {
      orgId,
      actorType: 'system',
      actorId: null,
      action,
      targetType: 'scan_staff',
      targetId: k.staffId,
      detail: { badgeId },
    });

  return {
    k,
    orgId,
    db,
    session,
    req,
    q,
    asSession,
    asKey,
    testBadge,
    liveBadge,
    googleSave,
    firstSignIn,
    audit,
  };
}

export type Bo7Kit = Awaited<ReturnType<typeof bo7Kit>>;
