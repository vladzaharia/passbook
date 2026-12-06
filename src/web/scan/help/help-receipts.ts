import type { z } from 'zod';
import type { ScanApprovalReceiptSchema } from '../../../shared/contracts/scan-badges.ts';
import type { ScanApi } from '../api/scan-api.ts';

export type ApprovalReceipt = z.infer<typeof ScanApprovalReceiptSchema>;

/** The approvals this person's badge gave on other devices, newest first (last 24 h). A doorbell is only a reason to read again. */
export function createReceipts(api: Pick<ScanApi, 'approvalReceipts'>, changed: () => void) {
  let items: readonly ApprovalReceipt[] = [];
  return {
    get items() {
      return items;
    },
    async refresh(signal?: AbortSignal): Promise<void> {
      try {
        const read = await api.approvalReceipts(signal ? { signal } : {});
        items = [...read.items].sort((a, b) => b.at - a.at);
      } catch {
        // A device without a bound badge is refused; the next doorbell or open reads again.
        return;
      }
      changed();
    },
    /** After Not me: the receipt is gone from the list until the server says otherwise. */
    drop(id: string): void {
      items = items.filter((r) => r.id !== id);
      changed();
    },
  };
}
