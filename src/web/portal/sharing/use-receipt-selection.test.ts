import { expect, it } from 'vitest';
import type { ProfileSharingItem } from '@/shared/contracts/profile-sharing-inbox.ts';
import { mergeReceiptPage } from './use-receipt-selection.ts';

it('does not duplicate the selected receipt when a later page contains it', () => {
  const selected = { requestId: 'selected' } as ProfileSharingItem;
  const other = { requestId: 'other' } as ProfileSharingItem;
  expect(
    mergeReceiptPage(
      { state: 'ready', items: [selected], nextCursor: 'next' },
      [selected, other],
      true,
    ),
  ).toEqual([selected, other]);
});
