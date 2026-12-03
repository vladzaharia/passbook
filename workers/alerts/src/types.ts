import type { AlertState } from './state.ts';

export interface AlertsEnv {
  EMAIL: SendEmail;
  STATE: DurableObjectNamespace<AlertState>;
  /** Comma-separated addresses, always mailed in addition to the synced platform admins. */
  ALERT_TO?: string;
  /** https URL that receives the same alerts as JSON. */
  ALERT_WEBHOOK_URL?: string;
}

/** One matched log line or tail outcome. `fields` hold only the rule's allowlisted, redacted values. */
export interface Hit {
  code: string;
  worker: string;
  at: number;
  fields: Record<string, string>;
  /** How many identical hits this stands for (default 1). */
  n?: number;
}

export interface AlertsHealth {
  recipients: number;
  recipientsSyncedAt: number | null;
  hasAlertTo: boolean;
  hasWebhook: boolean;
  lastErrorCode: string | null;
  lastErrorAt: number | null;
  lastSentAt: number | null;
  /** Last day (ms, UTC midnight) each producer's tail events arrived. */
  producers: { worker: string; lastDay: number }[];
}

export interface AlertsRpc {
  setRecipients(emails: string[]): Promise<void>;
  health(): Promise<AlertsHealth>;
}
