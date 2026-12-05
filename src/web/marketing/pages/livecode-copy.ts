import { LIVE_CODE_COPY } from '@/shared/copy/live-code.ts';

/**
 * Marketing words for LiveCode. The name is `LIVE_CODE_COPY.name`; if the pending trademark check
 * fails, change it there (to "Live code") and rebuild the mark. Nothing on the site spells it out.
 */
export const LIVE_CODE_MARKETING = {
  name: LIVE_CODE_COPY.name,
  line: LIVE_CODE_COPY.detail,
  from: 'Season Pass and up',
  more: 'Pricing',
} as const;
