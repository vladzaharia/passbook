import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { canUseConsole } from '../../../shared/sign-in.ts';
import {
  apiKeyMissing,
  bearerOf,
  SCANNER_COOKIE,
  SCANNER_TOKEN,
  type ScannerAuth,
  SESSION_COOKIE,
  type SessionAuth,
} from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { UnauthenticatedError } from '../../platform/errors.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { assertConsoleGroup, assertSignIn } from '../../platform/sign-in-guard.ts';
import { API_KEY_TOKEN, type KeyTerminal, keyTerminalOf } from './guard-api-key.ts';

const unauthenticated = () =>
  new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');

export type Credential = { scanner: ScannerAuth; key?: KeyTerminal } | { admin: SessionAuth };

/** Terminal bearer or a till's API key, else the device cookie, else a user session. */
export async function credentialOf(c: Context<AppBindings>, fresh = false): Promise<Credential> {
  const { scanners, sessions } = c.var.stores;
  // An upload and the type read are not contacts: they never move the floor the server holds queued reads to (batch.ts).
  // The device socket and `POST /device` are contacts: the reconnect grace (repo-device.ts) covers their order.
  const upload =
    (c.req.method === 'POST' && /\/batch$/.test(c.req.path)) ||
    (c.req.method === 'GET' && /\/device\/type$/.test(c.req.path));
  const meta = { ipPrefix: ipPrefix(c.req.header('cf-connecting-ip')), contact: !upload, fresh };
  const header = c.req.header('authorization');
  if (header) {
    const sent = bearerOf(c);
    if (sent === 'empty') throw apiKeyMissing();
    const token = sent?.token;
    if (token && API_KEY_TOKEN.test(token)) {
      const key = await keyTerminalOf(c, token);
      return { scanner: key.auth, key };
    }
    const auth =
      token && SCANNER_TOKEN.test(token) ? await scanners.resolve(token, 'bearer', meta) : null;
    if (!auth) throw unauthenticated();
    return { scanner: auth };
  }
  const cookie = getCookie(c, SCANNER_COOKIE);
  const device = cookie ? await scanners.resolve(cookie, 'cookie', meta) : null;
  const adminChosen = c.req.header('x-passbook-scan-admin') === '1' || !!c.req.query('setupId');
  if (device && !adminChosen) return { scanner: device };
  const sid = getCookie(c, SESSION_COOKIE);
  const session = sid ? await sessions.resolve(sid) : null;
  if (!session) throw unauthenticated();
  // The console opens the scanner's admin views: an email link does not. Without that choice an email
  // session is a holder's, not a scanner's, so it counts as no session and pairing still works.
  if (!adminChosen && !canUseConsole(session, serviceContext(c).clock.now()))
    throw unauthenticated();
  assertSignIn(c, session, 'idp');
  assertConsoleGroup(c, session);
  return { admin: session };
}

export interface GuardOptions {
  /** `GET /scan/session`, `POST|DELETE /scan/staff` and `POST /scan/unpair` run before anyone signs in. */
  staffOptional?: boolean;
  /** `GET /scan/session` and `POST /scan/unpair`: a customer or monitor screen may call them. */
  screens?: boolean;
  /** `/scan/help`: a customer or monitor device may raise, cancel and read its own request. */
  help?: boolean;
  /** Reads that poll (`GET /scan/help`): the staff binding is checked but its idle timer is not touched. */
  keepIdle?: boolean;
  /** Tenant capability required of user sessions; configuration management is the safe default. */
  capability?: 'scanning:read' | 'scanning:manage' | 'passes:operate';
  /** `draft`: count against `RL_SCAN_DRAFT` (key `d:<scanner>`) only, so drafts never use the commit's budget. `image`: `RL_SCAN_IMAGE` (key `i:<scanner>`), so browsing sample images never costs door scans. */
  rateNamespace?: 'draft' | 'image';
  /** The route's claim grant re-checks the scanner's epochs and the org in SQL: a cached entry needs no read first. */
  grant?: boolean;
}
