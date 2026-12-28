import { z } from 'zod';

// Random navigation hint. A receipt still requires the current beneficiary's private session.
export const ReceiptLocatorSchema = z.string().regex(/^[0-9a-f]{32}$/);
export const ReceiptPreviewSchema = z.strictObject({ locator: ReceiptLocatorSchema });

export function matchesReceiptOffer(value: {
  receiptOffer?: true | undefined;
  receiptLocator?: string | undefined;
}) {
  return (value.receiptOffer === true) === (value.receiptLocator !== undefined);
}
