import {
  ScanningSessionSettingsReadSchema,
  type SessionCustomerSettings,
} from '../../../shared/contracts/scanning-sessions.ts';

/** The session's customer block; a stored value that no longer parses is the defaults. */
export function parseCustomer(raw: unknown): SessionCustomerSettings {
  if (typeof raw !== 'string') return {};
  try {
    const parsed = ScanningSessionSettingsReadSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data.customer ?? {}) : {};
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}
