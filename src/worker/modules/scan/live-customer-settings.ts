import {
  type SessionCustomerSettings,
  SessionCustomerSettingsReadSchema,
} from '../../../shared/contracts/scan-customer-display.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** What an unreadable customer block gives: no name and no balance. */
const CLOSED: SessionCustomerSettings = { greet: false, showDraft: false };

/**
 * The session's customer block, parsed on its own so another field cannot void it. No session, or no
 * customer block, is the defaults; a document or block that cannot be read only gets stricter.
 */
export function parseCustomer(
  ctx: ServiceContext,
  orgId: string,
  raw: unknown,
): SessionCustomerSettings {
  if (raw === null || raw === undefined) return {};
  const unreadable = () => {
    ctx.log.warn('scan.customer_settings_unreadable', {
      orgId,
      code: 'SCAN_CUSTOMER_SETTINGS_UNREADABLE',
    });
    return CLOSED;
  };
  if (typeof raw !== 'string') return unreadable();
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return unreadable();
    throw error;
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return unreadable();
  const block = (doc as { customer?: unknown }).customer;
  if (block === undefined) return {};
  const parsed = SessionCustomerSettingsReadSchema.safeParse(block);
  return parsed.success ? parsed.data : unreadable();
}
