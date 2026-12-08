import type { LucideIcon } from 'lucide-react';
import { ACTION_ICON } from './action-icons.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });
const I = ACTION_ICON;

/** Staff practice kits: made, marked, kept, discarded. */
export const PRACTICE_ACTIONS = {
  'practice.kit_created': a('Practice item made', I.edit, 'info'),
  'practice.marked': a('Practice item marked', I.edit, 'info'),
  'practice.kept': a('Practice kept', I.edit, 'success'),
  'practice.discarded': a('Practice discarded', I.void, 'warning'),
};
