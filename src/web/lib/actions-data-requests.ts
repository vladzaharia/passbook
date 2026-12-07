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
