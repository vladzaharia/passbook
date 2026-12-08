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
    file: '0598_quad_codes.sql',
    kind: 'drop-table',
    table: 'pass_guest_codes',
    reason:
      'Guest codes move to pass_quad_codes (source guest) as QuadCodes; prod has no guest passes, so nothing is carried over.',
  },
  {
    file: '0592_status_incident_updates.sql',
    kind: 'table-rebuild',
    table: 'status_incidents',
    reason:
      'Rebuild keeps rows via status_incidents_v2 and status_incident_seed: adds the update timeline and withdrawn_at.',
  },
  {
    file: '0450_usage_event_emails.sql',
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
    file: '0497_idp_platform_admin.sql',
    kind: 'table-rebuild',
    table: 'platform_role_grants',
    reason: 'Rebuild keeps rows via a _keep_ copy: widens the role check to platform_admin.',
  },
  {
    file: '0509_beta_role.sql',
    kind: 'table-rebuild',
    table: 'platform_role_grants',
    reason: 'Rebuild keeps rows via a _keep_ copy: widens the role check to beta.',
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
  {
    file: '0525_idp_staff_beta.sql',
    kind: 'table-rebuild',
    table: 'idp_target_state',
    reason: 'Rebuild keeps rows via _keep_ copies: widens the target check to staff and beta.',
  },
  {
    file: '0525_idp_staff_beta.sql',
    kind: 'table-rebuild',
    table: 'idp_drift',
    reason: 'Rebuild keeps rows via _keep_ copies: widens the target check to staff and beta.',
  },
  {
    file: '0473_idp_provision.sql',
    kind: 'table-rebuild',
    table: 'platform_invitations',
    reason:
      'Rebuild keeps rows via _keep_ copies: adds name, support and an org to platform invitations.',
  },
  {
    file: '0483_personal_alone.sql',
    kind: 'table-rebuild',
    table: 'platform_invitations',
    reason: 'Rebuild keeps rows via _keep_ copies: a platform invitation may carry personal alone.',
  },
  {
    file: '0567_platform_invitation_staff_alone.sql',
    kind: 'table-rebuild',
    table: 'platform_invitations',
    reason: 'Rebuild keeps rows via _keep_ copies: a platform invitation may grant Staff alone.',
  },
  {
    file: '0421_identities_brands.sql',
    kind: 'table-rebuild',
    table: 'identity_runs',
    reason:
      "Rebuild keeps rows via a _keep_ copy: adds brand_id, and the target_type CHECK gains 'brand'.",
  },
  {
    file: '0424_wallet_brands.sql',
    kind: 'table-rebuild',
    table: 'wallet_provider_accounts',
    reason: 'Rebuild keeps rows via a _keep_ copy: adds brand_id and the per-brand uniqueness.',
  },
  {
    file: '0425_google_signer_ref.sql',
    kind: 'update-no-where',
    table: 'wallet_credential_versions',
    reason:
      "Backfill copies each version's signer_ref from its credential; every row is the target.",
  },
  {
    file: '0484_authority_holder_badge_pin.sql',
    kind: 'table-rebuild',
    table: 'authority_grants',
    reason:
      'Rebuild keeps rows via a _keep_ copy: widens the purpose CHECK for the holder badge PIN.',
  },
  {
    file: 'workers/polaris-binding/0005_staff_beta.sql',
    kind: 'table-rebuild',
    table: 'idp_grants',
    reason:
      'Rebuild copies every row and column into idp_grants_new and recreates the one index: widens the target CHECK to staff and beta.',
  },
  {
    file: '0514_authority_device_badge_takeover.sql',
    kind: 'table-rebuild',
    table: 'authority_grants',
    reason:
      'Rebuild keeps rows via a _keep_ copy: widens the device purpose CHECK for the badge takeover.',
  },
  {
    file: '0550_pass_bulk_runs_unvoid.sql',
    kind: 'table-rebuild',
    table: 'pass_bulk_runs',
    reason:
      'Rebuild copies every row and column into pass_bulk_runs_new and recreates both indexes and the developer trigger: widens the action CHECK to unvoid.',
  },
  {
    file: '0571_nfc_tag_keying.sql',
    kind: 'table-rebuild',
    table: 'nfc_tag_jobs',
    reason:
      'Rebuild copies every row and column into nfc_tag_jobs_new and recreates the triggers that name it: widens the kind CHECK to key and adds keyset_id.',
  },
  {
    file: '0565_identify_input_hash.sql',
    kind: 'table-rebuild',
    table: 'scan_identifies',
    reason:
      'Rebuild copies every row into scan_identifies_new and recreates the indexes and developer trigger: scopes the key unique by org and mode.',
  },
  {
    file: '0597_org_sso_sessions.sql',
    kind: 'table-rebuild',
    table: 'sessions',
    reason:
      'Rebuild copies every row and column into sessions_new and recreates the indexes and four triggers: adds the org_sso method and the scope org with their CHECKs.',
  },
];
