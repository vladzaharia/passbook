/**
 * Every file that compares a sign-in method (`amr`) with a literal, and what it does with an org sign-on
 * session (`amr-literals.test.ts` fails on an unlisted file). A site that tests `=== 'oidc'` already refuses
 * `org_sso`; widening one is the named package's job, never done in passing.
 */
export type AmrSiteClass =
  | 'refuse' // Polaris ID or the account owner only, for good
  | 'refuse-until-R2c' // the console's scan, asset, approval and workbench paths
  | 'refuse-until-R2b2' // step-up and the sign-in guard
  | 'widened' // a contract or parser that carries `org_sso`
  | 'scoped-sql' // proves one org in SQL (`tools/check-session-sql.ts`)
  | 'not-amr'; // a literal list that is not a sign-in method
export const AMR_SITES: Record<string, { class: AmrSiteClass; why: string }> = {
  'src/shared/spaces.ts': {
    class: 'refuse-until-R2b2',
    why: 'space access reads oidc; org_sso gets its branch with the flow',
  },
  'src/shared/contracts/session.ts': { class: 'widened', why: 'session response' },
  'src/shared/contracts/users.ts': { class: 'widened', why: 'sign-in methods and session rows' },
  'src/shared/contracts/person-details.ts': {
    class: 'not-amr',
    why: 'contact verification source',
  },
  'src/worker/modules/credential-offline/record-keys.ts': {
    class: 'refuse',
    why: 'offline issuer keys require a personal administrator session',
  },
  'src/worker/modules/credential-offline/repo-record-trust.ts': {
    class: 'refuse',
    why: 'recheck the administrator session when writing issuer trust',
  },
  'src/worker/modules/me/routes-profile.ts': {
    class: 'refuse',
    why: 'a magic link can prompt personal sign-in but cannot open the profile',
  },
  'src/worker/modules/nfc/carrier-programmer/test-stock.ts': {
    class: 'refuse',
    why: 'Test stock needs an administrator signed in with Polaris ID',
  },
  'src/worker/modules/nfc/repo-record-write.ts': {
    class: 'refuse',
    why: 'only a Polaris ID issuer can confirm a completed Test record',
  },
  'src/worker/modules/people/profile-session.ts': {
    class: 'refuse',
    why: 'personal browser session only',
  },
  'src/worker/modules/people/repo-access.ts': {
    class: 'refuse',
    why: 'recheck the personal profile owner at read time',
  },
  'src/worker/platform/authority-profile.ts': {
    class: 'refuse',
    why: 'bind profile writes to the personal browser session',
  },
  'src/shared/contracts/me.ts': { class: 'not-amr', why: 'email verification source' },
  'src/shared/contracts/status.ts': { class: 'not-amr', why: 'component kind' },
  'src/worker/modules/delivery/issuance-context.ts': {
    class: 'widened',
    why: 'queue payload parses an org_sso session',
  },
  'src/worker/modules/scan/live-actor-schema.ts': {
    class: 'widened',
    why: 'live actor payload parses an org_sso session',
  },
  'src/worker/platform/repo-session-strength-sql.ts': {
    class: 'scoped-sql',
    why: 'the SQL helpers',
  },
  'src/worker/platform/authority-staff-link.ts': {
    class: 'scoped-sql',
    why: 'staff link proves the link org',
  },
  'src/worker/platform/authority-principal.ts': { class: 'scoped-sql', why: 'membership proof' },
  'src/worker/modules/passes/repo-authority.ts': { class: 'scoped-sql', why: 'pass write proof' },
  'src/worker/modules/org-lifecycle/repo.ts': {
    class: 'scoped-sql',
    why: 'never passes the strong set',
  },
  'src/worker/modules/developer/repo-grants.ts': {
    class: 'scoped-sql',
    why: 'sandbox grants: never held',
  },
  'src/worker/modules/developer/repo-grants-reset.ts': {
    class: 'scoped-sql',
    why: 'sandbox grants: never held',
  },
  'src/worker/platform/auth.ts': { class: 'refuse', why: 'oidc-only guard' },
  'src/worker/platform/auth-workbench.ts': {
    class: 'refuse-until-R2c',
    why: 'workbench context resolves scopeOrg later',
  },
  'src/worker/platform/sign-in-guard.ts': {
    class: 'refuse-until-R2b2',
    why: 'step-up and break-glass routing',
  },
  'src/worker/modules/idp/operations.ts': {
    class: 'refuse',
    why: 'IdP operations: Polaris ID only',
  },
  'src/worker/modules/idp/repo-sources.ts': {
    class: 'refuse',
    why: 'IdP sources: Polaris ID only',
  },
  'src/worker/modules/idp/scim-effects.ts': { class: 'refuse', why: 'ends Polaris sessions only' },
  'src/worker/modules/me/service-account.ts': {
    class: 'refuse',
    why: 'account sessions list: personal',
  },
  'src/worker/modules/me/service-help.ts': { class: 'refuse', why: 'account recovery: personal' },
  'src/worker/modules/users/repo.ts': { class: 'refuse', why: 'primary email set by Polaris ID' },
  'src/worker/modules/api-keys/service-create.ts': {
    class: 'refuse',
    why: 'an org:sso key is never made by an org sign-on session',
  },
  'src/worker/modules/api-keys/service-rotate.ts': {
    class: 'refuse',
    why: 'an org:sso key is never rotated by an org sign-on session',
  },
  'src/worker/modules/api-keys/platform-key.ts': {
    class: 'refuse',
    why: 'platform keys: Polaris ID only',
  },
  'src/worker/modules/auth/account-claims.ts': {
    class: 'refuse',
    why: 'account claim by the owner',
  },
  'src/worker/modules/auth/repo-sessions.ts': {
    class: 'refuse',
    why: 'per-method revocation never touches org_sso; the org revoke names it with the scope',
  },
  'src/worker/modules/auth/repo-sessions-org-sso.ts': {
    class: 'scoped-sql',
    why: 'the org revoke selects org_sso sessions of one scope_org_id',
  },
  'src/worker/modules/auth/repo.ts': { class: 'refuse', why: 'primary email proof' },
  'src/worker/modules/auth/session-refusal.ts': { class: 'refuse', why: 'break-glass reason only' },
  'src/worker/modules/auth/session-handlers.ts': {
    class: 'refuse',
    why: 'IdP sign-out link only for oidc',
  },
  'src/worker/modules/developer/routes.ts': {
    class: 'refuse-until-R2c',
    why: 'developer space gate',
  },
  'src/worker/modules/identities/access.ts': {
    class: 'refuse-until-R2c',
    why: 'own Apple identity access',
  },
  'src/worker/modules/scan/asset-authority.ts': { class: 'refuse-until-R2c', why: 'scan assets' },
  'src/worker/modules/scan/approval-pin.ts': { class: 'refuse-until-R2c', why: 'approval step-up' },
  'src/worker/modules/scan/staff-link-join.ts': {
    class: 'refuse-until-R2c',
    why: 'staff link join',
  },
  'src/worker/modules/scan/live-attachment.ts': {
    class: 'refuse-until-R2c',
    why: 'live socket attachment',
  },
  'src/worker/modules/scan/live-auth-guards.ts': {
    class: 'refuse-until-R2c',
    why: 'live socket guard',
  },
};
/** Producers of sessions, exempt by name: they read the method they create. */
export const AMR_EXEMPT = [
  'src/shared/sign-in.ts',
  'src/worker/modules/auth/sessions.ts',
  'src/worker/modules/auth/service.ts',
];
