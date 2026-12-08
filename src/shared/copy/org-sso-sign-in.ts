/** Words of the org sign-on pages: one title and line per outcome. */
export const ORG_SSO_PAGE_COPY = {
  unavailable: {
    title: 'Sign-on unavailable',
    message: 'Sign-on is not available for this organization. Use your usual sign-in.',
  },
  expired: { title: 'Link expired', message: 'This sign-in took too long. Start again.' },
  cancelled: { title: 'Sign-in cancelled', message: 'Nothing was signed in. Start again.' },
  unverified: {
    title: "Couldn't verify sign-in",
    message: 'Your identity provider did not confirm it. Start again.',
  },
  provider: {
    title: 'Provider unreachable',
    message: 'Your identity provider did not answer. Try again in a minute.',
  },
  ORG_SSO_NOT_MEMBER: {
    title: 'Not a member',
    message: 'This address is not a member of the organization. Ask an admin to invite you.',
  },
  ORG_SSO_IDENTITY_CONFLICT: {
    title: 'Account conflict',
    message: 'This address is linked to another sign-in. Ask an org admin for help.',
  },
  ORG_SSO_ADMIN_REFUSED: {
    title: 'Use Polaris ID',
    message: 'Platform admins sign in with Polaris ID, not org sign-on.',
  },
  ORG_SSO_EMAIL_UNVERIFIED: {
    title: 'Email not verified',
    message: 'Your identity provider did not verify this email address.',
  },
  ORG_SSO_DOMAIN_NOT_CURRENT: {
    title: 'Domain not verified',
    message: "This email's domain is not verified for sign-on. Ask an org admin.",
  },
  tested: {
    title: 'Sign-on works',
    message: 'The test passed. You can close this page.',
  },
  done: 'Done',
} as const;

export type OrgSsoRefusal = Exclude<keyof typeof ORG_SSO_PAGE_COPY, 'done'>;
