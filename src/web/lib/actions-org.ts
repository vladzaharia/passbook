import { Pause, Play, SlidersHorizontal } from 'lucide-react';
import { ACTION_ICON } from './action-icons.ts';
import { ENTITY } from './entities.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: typeof Pause, tone: Tone) => ({ label, icon, tone });
const I = ACTION_ICON;

/** Organization lifecycle, features and export. */
export const ORG_ACTIONS = {
  'org.close': a('Organization closed', Pause, 'warning'),
  'org.create': a('Organization created', ENTITY.org.icon, 'success'),
  'org.delete': a('Organization deleted', I.delete, 'danger'),
  'org.entitlements_update': a('Organization features changed', SlidersHorizontal, 'info'),
  'org.export': a('Organization export started', I.download, 'info'),
  'org.export_download': a('Organization export downloaded', I.download, 'info'),
  'org.export_link': a('Organization export link made', I.download, 'info'),
  'org.pass_setup_update': a('Brand and channels updated', I.edit, 'info'),
  'org.purge': a('Organization data removed', I.delete, 'danger'),
  'org.reactivate': a('Organization reactivated', Play, 'success'),
  'org.reopen': a('Organization reopened', Play, 'success'),
  'org.suspend': a('Organization suspended', Pause, 'warning'),
  'org.update': a('Organization updated', I.edit, 'info'),
};
