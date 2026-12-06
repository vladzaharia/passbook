import { CircleCheck, type LucideIcon } from 'lucide-react';
import { ACTION_ICON } from './action-icons.ts';
import { ENTITY } from './entities.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Files behind a file-upload connection, and webhook secret changes. */
export const CONNECTION_FILE_ACTIONS = {
  'connection.webhook_secret': a('Webhook secret rotated', ACTION_ICON.rotate, 'info'),
  'connection.webhook_secret_revoke_previous': a(
    'Old webhook secret revoked',
    ACTION_ICON.rotate,
    'warning',
  ),
  'connection.secret_refused': a('Signing secret refused', ACTION_ICON.void, 'warning'),
  'connection.file_apply': a('File applied', CircleCheck, 'success'),
  'connection.file_discard': a('File discarded', ACTION_ICON.delete, 'warning'),
  'connection.file_reparse': a('File re-read', ENTITY.connection.icon, 'info'),
  'connection.file_upload': a('File uploaded', ENTITY.connection.icon, 'info'),
};
