import type { LucideIcon } from 'lucide-react';
import {
  CirclePause,
  CirclePlay,
  Download,
  FilePlus2,
  FileX2,
  Hourglass,
  ShieldCheck,
  Undo2,
  UserCheck,
} from 'lucide-react';
import { ACCESS_REQUEST_ACTIONS } from './actions-access-requests.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** The life of a holder's data request, and of a request to join PassBook (the same queue shape). */
export const DATA_REQUEST_ACTIONS = {
  ...ACCESS_REQUEST_ACTIONS,
  'profile.reset_cancelled': a('Sharing reset cancelled', Undo2, 'neutral'),
  'scan.profile_desk.card_outcome': a('Card update checked', UserCheck, 'info'),
  'scan.profile_desk.card_save': a('Card details saved', ShieldCheck, 'success'),
  'scan.profile_desk.card_view': a('Card details viewed', UserCheck, 'info'),
  'org_mode.scan.profile_desk_skip': a('Sharing check skipped', CirclePause, 'warning'),
  'org_mode.scan.profile_desk_reset': a('Sharing check reset', Undo2, 'info'),
  'org_mode.scan.card_save': a('Card update authorized', ShieldCheck, 'success'),
  'org_mode.scan.card_view': a('Card review authorized', ShieldCheck, 'info'),
  'profile.reset_approved': a('Sharing reset approved', ShieldCheck, 'success'),
  'profile.reset_viewed': a('Sharing reset reviewed', UserCheck, 'info'),
  'pass.profile_policy_attach': a('Sharing policy attached', ShieldCheck, 'info'),
  'scan.profile_desk.cancelled': a('Sharing review cancelled', Undo2, 'neutral'),
  'scan.profile_desk.opened': a('Sharing review opened', UserCheck, 'info'),
  'scan.profile_desk.permissions': a('Sharing permissions checked', ShieldCheck, 'info'),
  'template.profile_policy_approve': a('Sharing policy approved', ShieldCheck, 'success'),
  'data_request.create': a('Data request filed', FilePlus2, 'info'),
  'data_request.approve': a('Data request approved', UserCheck, 'success'),
  'data_request.decline': a('Data request declined', FileX2, 'warning'),
  'data_request.withdraw': a('Data request withdrawn', Undo2, 'neutral'),
  'data_request.extend': a('Data request extended', Hourglass, 'info'),
  'data_request.hold': a('Data request on hold', CirclePause, 'warning'),
  'data_request.resume': a('Data request resumed', CirclePlay, 'info'),
  'data_request.download': a('Data export downloaded', Download, 'info'),
  'data_request.done': a('Data request done', ShieldCheck, 'success'),
} as const;
