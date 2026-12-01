import { makeSession, makeUser } from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { createApiKeyStore } from '../modules/api-keys/service.ts';
import { createSessionStore } from '../modules/auth/sessions.ts';
import { grantKitMembership } from '../modules/passes/apple-release-test-fixtures.ts';
import type { Kit } from '../modules/passes/pass-test-fixtures.ts';
import { createScannerStore } from '../modules/scan/auth-store.ts';
import type { AuthStores } from './auth.ts';
import { all, run } from './db.ts';
import type { DeniedEvent } from './denied.ts';
import { sha256Hex } from './ids.ts';

export const ORIGIN = 'https://wallet.test';
export const STEP_UP_MS = 600_000;

export interface AppAuth {
  app: ReturnType<typeof createApp>;
  denied: DeniedEvent[];
  userId: string;
  /** A real session of an org admin. `authTime` defaults to the kit clock's now. */
  session(client: 'app' | 'web', authTime?: number | null): Promise<Record<string, string>>;
  /** Sends a request as the given headers; the clock is the kit's. */
  call(path: string, headers: Record<string, string>, init?: RequestInit): Promise<Response>;
  callJson(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<Response>;
}

/**
 * A real app, real session store and a denial recorder over the kit, with one org admin whose sessions
 * can be made as `client: 'app'` or `'web'` at a chosen sign-in time. No wall clock: `kit.clock` rules.
 */
export async function setupAppAuth(kit: Kit): Promise<AppAuth> {
  const denied: DeniedEvent[] = [];
  const stores: AuthStores = {
    sessions: createSessionStore(kit.env, kit.clock),
    apiKeys: createApiKeyStore(kit.env, kit.clock),
    scanners: createScannerStore(kit.env, kit.clock),
    onDenied: (event) => {
      denied.push(event);
    },
  };
  const user = await makeUser(kit.fx);
  await grantKitMembership(kit, kit.org.id, user.id, ['org_admin']);
  const app = createApp({ stores, clock: kit.clock });
  const call: AppAuth['call'] = async (path, headers, init = {}) =>
    app.request(
      `${ORIGIN}${path}`,
      { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } },
      kit.env,
    );
  return {
    app,
    denied,
    userId: user.id,
    async session(client, authTime) {
      const made = await makeSession(kit.fx, {
        userId: user.id,
        roles: ['admin', 'user'],
        ...(authTime !== undefined ? { authTime } : {}),
      });
      await run(kit.env.DB, 'UPDATE sessions SET client = ? WHERE id_hash = ?', [
        client,
        await sha256Hex(made.cookieValue),
      ]);
      return { ...made.headers, origin: ORIGIN };
    },
    call,
    callJson: (method, path, headers, body) =>
      call(path, headers, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
  };
}

/** A row count per table, so a test can show a refused request changed nothing. */
export async function stateDigest(db: D1Database): Promise<Record<string, number>> {
  const tables = await all<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'`,
  );
  const out: Record<string, number> = {};
  for (const { name } of tables) {
    const rows = await all<{ n: number }>(db, `SELECT COUNT(*) AS n FROM "${name}"`).catch(
      () => [],
    );
    out[name] = rows[0]?.n ?? 0;
  }
  return out;
}
