import type { IdpHealth, IdpRpc } from '../../src/worker/modules/idp/types.ts';
import type { FakeSetup, SetupEnv } from './fake-idp-setup.ts';

/** Sign-up policy in the fake Polaris ID. The default is already at the target; a test sets the fields to start from a fresh install. */
export interface FakeSignup {
  allowUserSignups: 'disabled' | 'withToken' | 'open';
  emailVerification: 'disabled' | 'optional' | 'required';
  requireUserEmail: boolean;
  emailsVerified: boolean;
  mail: boolean;
  /** Non-admin accounts that have not verified: what `required` would lock out. */
  unverified: number;
  /** The settings page is locked by the environment, or has a key the binding does not know. */
  refuse: 'config_ui_disabled' | 'config_layout' | 'users_unreadable' | null;
}

export const newFakeSignup = (): FakeSignup => ({
  allowUserSignups: 'withToken',
  emailVerification: 'required',
  requireUserEmail: true,
  emailsVerified: false,
  mail: true,
  unverified: 0,
  refuse: null,
});

/** The health facts the binding reports: `setupBlock` is empty, as the fake's health has nothing unsafe. */
export const signupHealth = (
  setup: FakeSetup,
): Pick<IdpHealth, 'setupBlock' | 'signup' | 'client' | 'features'> => {
  const { signup: s, client: c } = setup;
  return {
    setupBlock: [],
    features: { protectedMembers: true },
    signup: {
      allowUserSignups: s.allowUserSignups,
      emailVerification: s.emailVerification,
      requireUserEmail: s.requireUserEmail,
      emailsVerified: s.emailsVerified,
      defaultGroups: 0,
      mail: s.mail,
    },
    client: {
      name: 'PassBook',
      id: 'passbook-client',
      restricted: c.restricted,
      allowedRoles: [...c.allowed],
      logo: c.logo && c.darkLogo,
      callbacks: 1,
    },
  };
};

const refuse = (code: string, reason: string): never => {
  throw new Error(`${code}: ${reason}`);
};

/** `ensureSignupSettings` as the binding does it: two keys, only toward the policy value, owner preconditions first. */
export function signupMethods(env: SetupEnv): Pick<IdpRpc, 'ensureSignupSettings'> {
  const s = env.setup.signup;
  return {
    async ensureSignupSettings(ctx) {
      env.enter('ensureSignupSettings', true);
      if (typeof ctx?.dryRun !== 'boolean')
        refuse('IDP_REFUSED', 'Setup needs dryRun true or false.');
      if (s.refuse) refuse('IDP_UNSAFE_CONFIG', s.refuse);
      const from = { allowUserSignups: s.allowUserSignups, emailVerification: s.emailVerification };
      const to = { allowUserSignups: 'withToken', emailVerification: 'required' } as const;
      const changed =
        from.allowUserSignups !== to.allowUserSignups ||
        from.emailVerification !== to.emailVerification;
      const locks = from.emailVerification !== 'required';
      if (changed && locks) {
        if (!s.mail) refuse('IDP_UNSAFE_CONFIG', 'signup_needs_mail');
        if (!s.requireUserEmail || s.emailsVerified)
          refuse('IDP_UNSAFE_CONFIG', 'signup_needs_email_policy');
      }
      const unverifiedUsers = locks ? s.unverified : 0;
      const isDry = env.dry(ctx.dryRun, 'config_write');
      if (!isDry && unverifiedUsers > (ctx.acceptUnverified ?? 0))
        refuse('IDP_REFUSED', `unverified_users:${unverifiedUsers}`);
      if (!isDry && changed) {
        env.write();
        s.allowUserSignups = to.allowUserSignups;
        s.emailVerification = to.emailVerification;
      }
      return { changed, from, to, unverifiedUsers, dryRun: isDry };
    },
  };
}
