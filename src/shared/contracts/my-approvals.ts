import { z } from 'zod';
import { ApprovalReceiptSchema } from './scan-badges.ts';

/** The portal's rows: the receipt with who asked and where it stands. */
export const MyApprovalSchema = ApprovalReceiptSchema.extend({
  requester: z.string(),
  state: z.enum(['granted', 'used', 'disowned']),
});
export const MyApprovalsSchema = z.strictObject({ items: z.array(MyApprovalSchema).max(100) });
