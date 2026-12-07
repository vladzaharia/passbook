import type { ScanIdentifySetting } from '@/shared/contracts/scan-base.ts';

export const IDENTIFY_LABEL = 'Look up';
export const IDENTIFY_OPTIONS: { value: ScanIdentifySetting; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'allowed', label: 'Allowed' },
  { value: 'default', label: 'Starts in Look up' },
];
