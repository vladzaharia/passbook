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
