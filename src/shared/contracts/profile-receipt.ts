import { z } from 'zod';

// Random navigation hint. A receipt still requires the current beneficiary's private session.
export const ReceiptLocatorSchema = z.string().regex(/^[0-9a-f]{32}$/);
export const ReceiptPreviewSchema = z.strictObject({ locator: ReceiptLocatorSchema });

export const ProfileOfferFields = {
  /** A voluntary Test receipt prompt, on the winning online check-in response only. */
  receiptOffer: z.literal(true).optional(),
  receiptLocator: ReceiptLocatorSchema.optional(),
  /** A named Test operator can privately review the accepted details of this new arrival. */
  optionalView: z.literal(true).optional(),
};

export function matchesReceiptOffer(value: {
  receiptOffer?: true | undefined;
  receiptLocator?: string | undefined;
}) {
  return (value.receiptOffer === true) === (value.receiptLocator !== undefined);
}
