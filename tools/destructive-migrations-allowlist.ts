import type { DestructiveKind } from './lib/destructive-sql.ts';

/**
 * Reviewed destructive statements. Each entry names one target (table, plus column where the statement has one) in one
 * migration, so a later destructive statement in the same file still fails. A new entry needs a second reviewer.
 */
export interface DestructiveAllowance {
  file: string;
  kind: DestructiveKind;
  table: string;
  column?: string;
  reason: string;
}

export const DESTRUCTIVE_ALLOWLIST: readonly DestructiveAllowance[] = [
  {
    file: '0431_usage_event_emails.sql',
    kind: 'upsert-select',
    table: 'usage_daily',
    reason:
      'Inside the usage_emails_sent and usage_event_emails trigger bodies: counts one sent email per row, runs at send time, not at migration time.',
  },
  {
    file: '0350_help_webhook_feed.sql',
    kind: 'table-rebuild',
    table: 'webhook_attempts',
    reason:
      'Rebuild keeps rows via _keep_ copies: adds help_request_id and scanner_id to event_feed.',
  },
  {
    file: '0350_help_webhook_feed.sql',
    kind: 'table-rebuild',
    table: 'webhook_deliveries',
    reason:
      'Rebuild keeps rows via _keep_ copies: adds help_request_id and scanner_id to event_feed.',
  },
  {
    file: '0350_help_webhook_feed.sql',
    kind: 'table-rebuild',
    table: 'event_feed',
    reason:
      'Rebuild keeps rows via _keep_ copies: adds help_request_id and scanner_id to event_feed.',
  },
  {
    file: '0356_idp_personal.sql',
    kind: 'table-rebuild',
    table: 'platform_role_grants',
    reason: 'Rebuild keeps rows via _keep_ copies: widens the Polaris ID personal-group checks.',
  },
  {
    file: '0356_idp_personal.sql',
    kind: 'table-rebuild',
    table: 'idp_target_state',
    reason: 'Rebuild keeps rows via _keep_ copies: widens the Polaris ID personal-group checks.',
  },
  {
    file: '0356_idp_personal.sql',
    kind: 'table-rebuild',
    table: 'idp_drift',
    reason: 'Rebuild keeps rows via _keep_ copies: widens the Polaris ID personal-group checks.',
  },
];
