import { writeFreeze } from './freeze.ts';
import { alert, logRefusal, type Meta, meta } from './ledger.ts';
import { CONFIG_WRITE, failure, ok, type Req } from './pocket-http.ts';
import { refuse } from './policy.ts';
import { CONFIG_PUT } from './routes.ts';
import { setupRunner } from './setup-shell.ts';
import type { SetupRpc, SignupCtx, SignupPolicy, SignupResult } from './setup-types.ts';
import type { Shared } from './shared.ts';
import { invalidateHealth } from './store.ts';
import { IdpError } from './types.ts';

/**
 * Every key of Polaris ID's application configuration at v2.19.3 (`AppConfigUpdateDto`). The PUT replaces the whole
 * configuration and resets what is missing to its default, so the body must carry exactly these.
 */
export const CONFIG_KEYS: readonly string[] = [
  'appName',
  'sessionDuration',
  'homePageUrl',
  'emailsVerified',
  'disableAnimations',
  'allowOwnAccountEdit',
  'allowUserSignups',
  'signupDefaultUserGroupIDs',
  'signupDefaultCustomClaims',
  'accentColor',
  'requireUserEmail',
  'smtpHost',
  'smtpPort',
  'smtpFrom',
  'smtpUser',
  'smtpPassword',
  'smtpTls',
  'smtpSkipCertVerify',
  'ldapEnabled',
  'ldapUrl',
  'ldapBindDn',
  'ldapBindPassword',
  'ldapBase',
  'ldapUserSearchFilter',
  'ldapUserGroupSearchFilter',
  'ldapSkipCertVerify',
  'ldapAttributeUserUniqueIdentifier',
  'ldapAttributeUserUsername',
  'ldapAttributeUserEmail',
  'ldapAttributeUserFirstName',
  'ldapAttributeUserLastName',
  'ldapAttributeUserDisplayName',
  'ldapAttributeUserProfilePicture',
  'ldapAttributeGroupMember',
  'ldapAttributeGroupUniqueIdentifier',
  'ldapAttributeGroupName',
  'ldapAdminGroupName',
  'ldapSoftDeleteUsers',
  'webauthnUserVerification',
  'webauthnAllowSyncedPasskeys',
  'webauthnAuthenticatorAttachment',
  'emailOneTimeAccessAsAdminEnabled',
  'emailOneTimeAccessAsUnauthenticatedEnabled',
  'emailLoginNotificationMode',
  'emailApiKeyExpirationEnabled',
  'emailVerification',
  'cimdUrlAllowlist',
  'autoCreateOidcClientSecret',
];

type Key = keyof SignupPolicy;
/** The only values the write can express, and what each may move from. */
const TARGET: { [K in Key]: { to: SignupPolicy[K]; from: readonly string[] } } = {
  allowUserSignups: { to: 'withToken', from: ['disabled', 'open'] },
  emailVerification: { to: 'required', from: ['disabled', 'optional'] },
};
const KEYS = Object.keys(TARGET) as Key[];
/** What Polaris ID answers for a secret when its settings UI is disabled. */
const REDACTED = 'XXXXXXXXXX';
const USER_PAGES = 200;
const sameKeys = (a: Record<string, string>) =>
  Object.keys(a).length === CONFIG_KEYS.length && CONFIG_KEYS.every((k) => k in a);

/**
 * The body of the write must be the pre-image with at most the two target keys moved, each only to its policy
 * value and only from a value it may leave. Anything else is refused before a request is built.
 */
export function assertConfigBody(pre: Record<string, string>, body: Record<string, string>): void {
  if (!sameKeys(pre) || !sameKeys(body)) refuse('The configuration body has other keys.');
  for (const k of CONFIG_KEYS) {
    const target = TARGET[k as Key];
    if (body[k] === pre[k]) continue;
    if (!target || body[k] !== target.to || !target.from.includes(pre[k] as string))
      refuse(`The configuration body changes ${k}.`);
  }
}

/** `GET /all` as a key to string-value map; null when it is not the expected list. */
function parseConfig(body: unknown): Record<string, string> | null {
  if (!Array.isArray(body)) return null;
  const out: Record<string, string> = {};
  for (const item of body as { key?: unknown; value?: unknown }[]) {
    if (typeof item?.key !== 'string' || typeof item.value !== 'string' || item.key in out)
      return null;
    out[item.key] = item.value;
  }
  return out;
}

/** Non-admin accounts that have not verified their email: `required` withholds every app from them. */
async function countUnverified(req: Req, users: (s: string, p: number) => string): Promise<number> {
  let n = 0;
  for (let page = 1; page <= USER_PAGES; page++) {
    const res = await req('GET', users('', page));
    if (!ok(res)) throw failure(res);
    const b = res.body as { data?: unknown; pagination?: { totalPages?: unknown } } | null;
    for (const u of Array.isArray(b?.data) ? (b.data as Record<string, unknown>[]) : [])
      if (u?.isAdmin !== true && u?.emailVerified !== true) n++;
    const pages = b?.pagination?.totalPages;
    if (typeof pages !== 'number' || page >= pages) return n;
  }
  throw new IdpError('IDP_UNSAFE_CONFIG', 'users_unreadable');
}

const NFC = (v: string | undefined) => v?.normalize('NFC');

/**
 * The sign-up policy in Polaris ID's application configuration: the one place the binding writes it. The PUT
 * replaces everything, so the body is the configuration just read with two keys moved to their policy values.
 * No configuration value is logged, ledgered or returned: the configuration holds mail and directory passwords.
 */
export function setupConfigApi(s: Shared): Pick<SetupRpc, 'ensureSignupSettings'> {
  const { env, r, call, db, deps } = s;
  const run = setupRunner(s);

  return {
    async ensureSignupSettings(ctx: SignupCtx): Promise<SignupResult> {
      const accept = await call.guard(meta('ensureSignupSettings'), () => {
        const a = (ctx as { accept?: unknown } | null)?.accept;
        if (a === undefined) return false;
        if (!Array.isArray(a) || a.length > 1 || a.some((x) => x !== 'unverified_users'))
          refuse('Invalid accept.');
        return a.length === 1;
      });
      return run(
        {
          method: 'ensureSignupSettings',
          delta: 'signup_settings',
          lease: 'setup:config',
          bucket: 'config_write',
          fresh: true,
        },
        ctx,
        async ({ req, dry, m, note }) => {
          /** A refusal is ledgered with its short code, then thrown. */
          const stop = async (code: 'IDP_UNSAFE_CONFIG' | 'IDP_REFUSED', reason: string) => {
            await logRefusal(db, m, deps.now(), reason);
            return new IdpError(code, reason);
          };
          m.target = 'application-configuration';
          if (env.POCKET_ID_API !== 'v2') throw await stop('IDP_UNSAFE_CONFIG', 'config_layout');
          const read = await req('GET', r.config);
          if (!ok(read)) throw failure(read);
          const pre = parseConfig(read.body);
          if (!pre || !sameKeys(pre)) throw await stop('IDP_UNSAFE_CONFIG', 'config_layout');
          if (pre.smtpPassword === REDACTED || pre.ldapBindPassword === REDACTED)
            throw await stop('IDP_UNSAFE_CONFIG', 'config_ui_disabled');

          const from = {} as SignupPolicy;
          const to = {} as SignupPolicy;
          for (const k of KEYS) {
            const v = pre[k] as string;
            if (v !== TARGET[k].to && !TARGET[k].from.includes(v))
              throw await stop('IDP_UNSAFE_CONFIG', 'config_layout');
            (from as Record<Key, string>)[k] = v;
            (to as Record<Key, string>)[k] = TARGET[k].to;
          }
          const moves = KEYS.filter((k) => from[k] !== to[k]);
          if (!moves.length) return { changed: false, from, to, unverifiedUsers: 0, dryRun: dry };

          if (!pre.smtpHost?.trim() || !pre.smtpFrom?.trim())
            throw await stop('IDP_UNSAFE_CONFIG', 'signup_needs_mail');
          if (pre.requireUserEmail !== 'true' || pre.emailsVerified !== 'false')
            throw await stop('IDP_UNSAFE_CONFIG', 'signup_needs_email_policy');

          const verifying = moves.includes('emailVerification');
          const unverifiedUsers = verifying ? await countUnverified(req, r.users) : 0;
          // Key names and policy values only: the end row of the ledger carries this reason.
          m.reason = moves.map((k) => `${k}:${from[k]}>${to[k]}`).join(',');
          const result = { changed: true, from, to, unverifiedUsers, dryRun: dry };
          if (dry) {
            await note();
            return result;
          }
          if (unverifiedUsers > 0 && !accept)
            throw await stop('IDP_REFUSED', `unverified_users:${unverifiedUsers}`);

          const body: Record<string, string> = { ...pre };
          for (const k of moves) body[k] = to[k];
          assertConfigBody(pre, body);
          // The answer holds the saved configuration, secrets included: it is dropped unread.
          const put = await req('PUT', CONFIG_PUT, { ...body, [CONFIG_WRITE]: true });
          if (!ok(put)) throw failure(put);

          const bad = await readBack(req, pre, to);
          if (bad) {
            await drift(m, bad);
            throw new IdpError('IDP_DRIFT', 'config_readback');
          }
          await invalidateHealth(db);
          return result;
        },
      );
    },
  };

  /** Key names that do not hold after the write, or none. A second read answers; its values are never kept. */
  async function readBack(
    req: Req,
    pre: Record<string, string>,
    to: SignupPolicy,
  ): Promise<string[] | null> {
    const res = await req('GET', r.config);
    const after = ok(res) ? parseConfig(res.body) : null;
    if (!after || !sameKeys(after)) return ['key_set'];
    const bad = CONFIG_KEYS.filter((k) => {
      const want = k in to ? to[k as Key] : pre[k];
      return k === 'appName' ? NFC(after[k]) !== NFC(want) : after[k] !== want;
    });
    return bad.length ? bad : null;
  }

  /** The write did not come back as sent: pause every change until the owner looks. */
  async function drift(m: Meta, keys: string[]): Promise<void> {
    alert('error', 'idp.config_readback', { keys });
    await invalidateHealth(db);
    await writeFreeze(db, 'config_readback', m.actor ?? 'system:binding', deps.now());
  }
}
