import type { LucideIcon } from 'lucide-react';
import { MailPlus, Trash2, Undo2, UserX } from 'lucide-react';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** The life of a request to join PassBook. */
export const ACCESS_REQUEST_ACTIONS = {
  'access_request.invite': a('Access request invited', MailPlus, 'info'),
  'access_request.decline': a('Access request declined', UserX, 'warning'),
  'access_request.reopen': a('Access request reopened', Undo2, 'info'),
  'access_request.delete': a('Access request deleted', Trash2, 'neutral'),
} as const;
