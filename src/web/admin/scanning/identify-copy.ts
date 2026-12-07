import type { ScanIdentifySetting } from '@/shared/contracts/scan-base.ts';

export const IDENTIFY_LABEL = 'Look up';
export const IDENTIFY_OPTIONS: { value: ScanIdentifySetting; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'allowed', label: 'Allowed' },
  { value: 'default', label: 'Starts in Look up' },
];

/** The nouns of the Activity list for each Show choice. */
export const ACTIVITY_WORDS = {
  scan: { caption: 'Scans', empty: 'No scans yet', noun: ['scan', 'scans'] as [string, string] },
  identify: {
    caption: `${IDENTIFY_LABEL}s`,
    empty: `No ${IDENTIFY_LABEL.toLowerCase()}s yet`,
    noun: [IDENTIFY_LABEL.toLowerCase(), `${IDENTIFY_LABEL.toLowerCase()}s`] as [string, string],
  },
  all: {
    caption: 'Activity',
    empty: 'No entries yet',
    noun: ['entry', 'entries'] as [string, string],
  },
};
