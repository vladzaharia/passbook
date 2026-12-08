import { notice } from './org-closed.ts';

export type OrgSsoChange =
  | 'config_changed'
  | 'domain_suspended'
  | 'suspended'
  | 'enabled'
  | 'enforced'
  | 'unenforced'
  | 'disabled'
  | 'exemption_added'
  | 'exemption_removed'
  | 'exemption_used'
  | 'platform_suspended';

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
  enabled: (org) => [
    `Sign-on turned on for ${org}`,
    `Sign-on is on for ${org}. Polaris ID still works. If this was not you, review the settings in the Console.`,
    'Sign-on turned on',
  ],
  enforced: (org, detail) => [
    `Sign-on required for ${org}`,
    `${org} now requires its own sign-on. Other sign-ins lost access to it${detail ? `: ${detail}` : ''}. If this was not you, review the settings in the Console.`,
    'Sign-on required',
  ],
  unenforced: (org) => [
    `Sign-on no longer required for ${org}`,
    `${org} no longer requires its own sign-on, and its sign-on sessions were ended.`,
    'Sign-on not required',
  ],
  disabled: (org) => [
    `Sign-on turned off for ${org}`,
    `Sign-on is off for ${org}, and its sign-on sessions were ended.`,
    'Sign-on turned off',
  ],
  exemption_added: (org, detail) => [
    `Sign-on exemption added for ${org}`,
    `${detail || 'An admin'} can reach ${org} with Polaris ID while sign-on is required.`,
    'Sign-on exemption added',
  ],
  exemption_removed: (org, detail) => [
    `Sign-on exemption removed for ${org}`,
    `${detail || 'An admin'} can no longer reach ${org} with Polaris ID while sign-on is required.`,
    'Sign-on exemption removed',
  ],
  exemption_used: (org, detail) => [
    `Sign-on exemption used for ${org}`,
    `${detail || 'An exempt admin'} reached ${org} with Polaris ID while sign-on is required. If this was not expected, remove the exemption in the Console.`,
    'Sign-on exemption used',
  ],
  platform_suspended: (org, detail) => [
    `Sign-on suspended for ${org} by PassBook`,
    `PassBook suspended sign-on for ${org} and ended its sign-on sessions${detail ? `. Reason: ${detail}` : ''}. Test and turn it on again when it is ready.`,
    'Sign-on suspended',
  ],
};

/** To every org admin on a sign-on change. Never carries a secret or a token. */
export const orgSsoNoticeEmail = (base: string, org: string, change: OrgSsoChange, detail = '') => {
  const [subject, body, title] = COPY[change](org, detail);
  return notice(base, subject, body, org, title);
};
