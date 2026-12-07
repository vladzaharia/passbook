import type { IdentifyResult } from '../machine/identify-state.ts';

/** Words only Look up's screens use; the shared ones are `SCAN_IDENTIFY_COPY`. */
export const LOOK_COPY = {
  status: { active: 'Valid', voided: 'Voided', expired: 'Expired', removed: 'Removed' },
  recent: 'Recent',
  notes: 'Notes',
  moreNotes: '{n} more',
  failed: {
    headline: "Couldn't look up",
    sub: 'Check the connection and try again.',
    retry: 'Try again',
  },
  noteTitle: 'Add note',
  noteLabel: 'Note',
  notePlaceholder: 'Write a note',
  noteSave: 'Save',
  noteCancel: 'Cancel',
  noteCount: '{n} / {max}',
  outcome: { in: 'In', out: 'Out', no: 'Refused' },
} as const;

export type LookPass = NonNullable<IdentifyResult['record']>['passes'][number];
