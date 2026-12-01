import { AGREEMENT_BODY_MAX } from '@/shared/contracts/scan-agreements.ts';
import { formatCount } from '@/web/lib/format.ts';

export const AGREEMENT_COPY = {
  empty: 'No agreements yet',
  newAgreement: 'New agreement',
  newVersion: 'New version',
  kind: { agreement: 'Agreement', waiver: 'Waiver' },
  minors: { none: 'No minors', guardian: 'Guardian signs' },
  reaccept: { label: 'Earlier signatures', ask: 'Out of date', never: 'Stay current' },
  settings: 'Settings',
  readOnlyText: 'Text',
  titleError: 'Enter a title of up to 80 characters.',
  bodyEmpty: 'Enter the text.',
  bodyOver: `Shorten the text to ${formatCount(AGREEMENT_BODY_MAX)} characters.`,
  published: 'Published versions cannot be changed. Add a new version to edit.',
  archived: 'Archived. Restore it to edit.',
  includedLine: 'Walk-ins sign your agreements and waivers.',
} as const;
