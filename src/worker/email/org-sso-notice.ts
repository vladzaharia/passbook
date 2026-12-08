import { notice } from './org-closed.ts';

export type OrgSsoChange = 'config_changed' | 'domain_suspended' | 'suspended';

const COPY: Record<OrgSsoChange, (org: string, detail: string) => [string, string, string]> = {
  config_changed: (org) => [
    `Sign-on settings changed for ${org}`,
    `The sign-on settings for ${org} were changed. Sign-on is off until it is tested and turned on again, and its sessions were ended. If this was not you, review the settings in the Console.`,
    'Sign-on settings changed',
  ],
  domain_suspended: (org, domain) => [
    `Sign-on domain suspended for ${org}`,
    `The domain ${domain} no longer shows its verification record, so ${org} stopped accepting sign-ons from it and ended their sessions. Restore the DNS record to resume.`,
    'Sign-on domain suspended',
  ],
  suspended: (org) => [
    `Sign-on suspended for ${org}`,
    `No verified domain is left, so sign-on for ${org} is suspended. Restore a domain's DNS record, then test and turn it on again.`,
    'Sign-on suspended',
  ],
};

/** To every org admin on a sign-on change. Never carries a secret or a token. */
export const orgSsoNoticeEmail = (base: string, org: string, change: OrgSsoChange, detail = '') => {
  const [subject, body, title] = COPY[change](org, detail);
  return notice(base, subject, body, org, title);
};
