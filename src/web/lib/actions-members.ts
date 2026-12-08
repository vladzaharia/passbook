import {
  KeyRound,
  Link2,
  type LucideIcon,
  MailCheck,
  MailPlus,
  MailWarning,
  MailX,
  ShieldX,
  UserCheck,
  UserCog,
  UserMinus,
} from 'lucide-react';
import { BILLING_ACTIONS } from './actions-billing.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Invitations, memberships and the security notice: sent, accepted, resent, revoked, joined, changed, removed. */
export const MEMBER_ACTIONS = {
  ...BILLING_ACTIONS,
  'org.credentials.revoke': a('Recent access revoked', ShieldX, 'danger'),
  'org.security_notice': a('Security notice sent', MailWarning, 'warning'),
  'org_invitation.accept': a('Invitation accepted', MailCheck, 'success'),
  'org_invitation.create': a('Member invited', MailPlus, 'success'),
  'org_invitation.roles': a('Invitation roles changed', MailPlus, 'info'),
  'org_invitation.resend': a('Invitation resent', MailPlus, 'info'),
  'org_invitation.revoke': a('Invitation revoked', MailX, 'warning'),
  'org_scim_token.mint': a('Team sync token made', KeyRound, 'info'),
  'org_scim_token.revoke': a('Team sync token revoked', ShieldX, 'warning'),
  'org_membership.scim_refused': a('Removal by team sync refused', ShieldX, 'warning'),
  'org_sso.config_changed': a('Org sign-on changed', KeyRound, 'warning'),
  'org_sso.domain_suspended': a('Org sign-on domain suspended', ShieldX, 'warning'),
  'org_sso.linked': a('Org sign-on linked', Link2, 'info'),
  'org_sso.refused': a('Org sign-on refused', ShieldX, 'warning'),
  'org_sso.tested': a('Org sign-on tested', KeyRound, 'info'),
  'org_sso.suspended': a('Org sign-on suspended', ShieldX, 'danger'),
  'org_scim_link.match': a('Team sync linked an existing member', Link2, 'info'),
  'org_membership.create': a('Member joined', UserCheck, 'success'),
  'org_membership.revoke': a('Member removed', UserMinus, 'warning'),
  'org_membership.roles': a('Member roles changed', UserCog, 'info'),
};
