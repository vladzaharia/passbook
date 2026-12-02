import { writeFreeze } from './freeze.ts';
import { defaultClaimsManaged } from './health-gate.ts';
import { alert, logRefusal, type Meta, meta } from './ledger.ts';
import { CONFIG_WRITE, failure, ok, type PocketResponse, type Req } from './pocket-http.ts';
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
/** Pages of 100 accounts read in one run; past it the count is not trusted. */
const USER_PAGES = 5;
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

/**
 * Non-admin accounts that have not verified their email: `required` withholds every app from them. Each page is its
 * own `setup_read` reservation. An answer that is not the expected list, or more pages than the cap, is unreadable.
 */
async function countUnverified(
  page: (n: number) => Promise<PocketResponse>,
  unreadable: () => Promise<IdpError>,
): Promise<number> {
  let n = 0;
  for (let p = 1; p <= USER_PAGES; p++) {
    const res = await page(p);
    if (!ok(res)) throw failure(res);
    const b = res.body as { data?: unknown; pagination?: { totalPages?: unknown } } | null;
    const pages = b?.pagination?.totalPages;
    if (!Array.isArray(b?.data) || typeof pages !== 'number') throw await unreadable();
    for (const u of b.data as Record<string, unknown>[])
      if (u?.isAdmin !== true && u?.emailVerified !== true) n++;
    if (p >= pages) return n;
  }
  throw await unreadable();
}

/** Default sign-up groups in the stored JSON list; null when it is not a list. */
function defaultGroupCount(raw: string | undefined): number | null {
  if (!raw?.trim()) return 0;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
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
      const accepted = await call.guard(meta('ensureSignupSettings'), () => {
        const c = ctx as { accept?: unknown; acceptUnverified?: unknown } | null;
        const a = c?.accept;
        if (
          a !== undefined &&
          (!Array.isArray(a) || a.length > 1 || a.some((x) => x !== 'unverified_users'))
        )
          refuse('Invalid accept.');
        const n = c?.acceptUnverified;
        if (n === undefined) return 0;
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
          refuse('Invalid acceptUnverified.');
        return n;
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
        async ({ req, dry, m, note, settings }) => {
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

          // New accounts would join these groups and claims on a sign-up token: not a call for the binding.
          if (moves.includes('allowUserSignups') && from.allowUserSignups === 'disabled') {
            if (defaultGroupCount(pre.signupDefaultUserGroupIDs) !== 0)
              throw await stop('IDP_UNSAFE_CONFIG', 'signup_default_groups');
            if (defaultClaimsManaged(pre.signupDefaultCustomClaims, settings.claimKeys))
              throw await stop('IDP_UNSAFE_CONFIG', 'signup_default_groups');
          }

          const verifying = moves.includes('emailVerification');
          const unverifiedUsers = verifying
            ? await countUnverified(
                (n) =>
                  call.ledgered(
                    'setup_read',
                    meta('signupUsersPage', { ref: m.ref, actor: m.actor, target: 'users' }),
                    (rq) => rq('GET', r.users('', n)),
                  ),
                () => stop('IDP_UNSAFE_CONFIG', 'users_unreadable'),
              )
            : 0;
          // Key names and policy values only: the end row of the ledger carries this reason.
          m.reason = moves.map((k) => `${k}:${from[k]}>${to[k]}`).join(',');
          const result = { changed: true, from, to, unverifiedUsers, dryRun: dry };
          if (dry) {
            await note();
            return result;
          }
          if (unverifiedUsers > accepted)
            throw await stop('IDP_REFUSED', `unverified_users:${unverifiedUsers}`);

          const body: Record<string, string> = { ...pre };
          for (const k of moves) body[k] = to[k];
          assertConfigBody(pre, body);
          // The answer holds the saved configuration, secrets included: it is dropped unread.
          // A thrown or timed-out PUT, or a 5xx, may still have been applied: only the read-back says.
          try {
            const put = await req('PUT', CONFIG_PUT, { ...body, [CONFIG_WRITE]: true });
            if (!ok(put) && put.status < 500) throw failure(put);
          } catch (error) {
            if (!(error instanceof IdpError && error.code === 'IDP_UPSTREAM')) throw error;
          }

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
    let after: Record<string, string> | null = null;
    try {
      const res = await req('GET', r.config);
      after = ok(res) ? parseConfig(res.body) : null;
    } catch {
      after = null;
    }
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
