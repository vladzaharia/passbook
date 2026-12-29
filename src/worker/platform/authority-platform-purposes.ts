import { CREATOR_ORG_PURPOSE, PERSONAL_ORG_PURPOSE } from './authority-personal.ts';

/** Purposes only a platform admin session holds: no org principal, key or job. */
export const PLATFORM_ADMIN_PURPOSES: readonly string[] = [
  'platform.carrier.stock',
  'platform.carrier.assign',
  'platform.carrier.link',
  'platform.carrier.loss',
  PERSONAL_ORG_PURPOSE,
  CREATOR_ORG_PURPOSE,
  'org_mode.wallet.enrolment_hold',
  'org_mode.wallet.enrolment_release',
  'org_mode.wallet.migration_resolve',
  'platform.user.admin_role_drop',
];

/** The purposes a platform admin may run on a suspended org: offboarding ends what the user holds there. */
export const INACTIVE_OK_PLATFORM: readonly string[] = [
  'org.member.revoke',
  'org.developer.remove',
  'org.scan.staff.unlink',
  'org.org.credentials_revoke',
];
