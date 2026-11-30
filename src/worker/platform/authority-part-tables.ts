// How a part ties the tables the guarded and bearing lists leave out. A test applies the migrations and
// fails when any table is on no list (authority-schema-lists.test.ts).
import type { Edge } from './authority-tables.ts';

const to = (column: string, parent: string, key = 'id'): Edge[] => [{ column, parent, key }];

/** Org-less children: a part reaches a row only through a tied row of its parent. */
export const PART_EDGES: Readonly<Record<string, Edge[]>> = {
  template_versions: to('template_id', 'templates'),
  template_version_extras: to('template_id', 'templates'),
  template_version_extra_sets: to('template_id', 'templates'),
  template_version_hashes: to('template_id', 'templates'),
  template_version_tombstones: to('template_id', 'templates'),
  connection_inbox: to('connection_id', 'connections'),
  webhook_events: to('connection_id', 'connections'),
  push_results: to('outbox_id', 'outbox'),
  devices: to('identity_id', 'signing_identities'),
  identity_certificates: to('identity_id', 'signing_identities'),
  wallet_sa_keys: to('credential_id', 'wallet_credentials'),
  device_pass_devices: to('device_pass_id', 'device_passes'),
  scan_quarantine_exclusions: to('scan_id', 'scans'),
  wallet_provider_instance_operations: to('instance_id', 'wallet_provider_instances'),
  wallet_provider_offer_refs: to('instance_id', 'wallet_provider_instances'),
  wallet_provider_callback_events: to('instance_id', 'wallet_provider_instances'),
  wallet_provider_instance_dirty: to('instance_id', 'wallet_provider_instances'),
  wallet_google_callback_bindings: to('instance_id', 'wallet_provider_instances'),
  wallet_google_messages: to('instance_id', 'wallet_provider_instances'),
  wallet_google_revocation_confirmations: to('instance_id', 'wallet_provider_instances'),
  wallet_samsung_fetch_refs: to('instance_id', 'wallet_provider_instances'),
  wallet_provider_instance_outcomes: to('operation_id', 'wallet_provider_instance_operations'),
  wallet_provider_sync_targets: to('operation_id', 'wallet_provider_instance_operations'),
  wallet_google_callback_replays: to('account_id', 'wallet_provider_accounts'),
  wallet_google_classes: to('release_id', 'template_releases'),
  wallet_projection_art: to('candidate_id', 'template_candidates'),
  wallet_projection_art_files: to('candidate_id', 'template_candidates'),
  wallet_projection_pause_checks: to('candidate_id', 'template_candidates'),
  wallet_samsung_card_state: to('candidate_id', 'template_candidates'),
  wallet_samsung_country_hints: to('ref_id', 'wallet_samsung_fetch_refs'),
  workflow_release_snapshot_sets: to('instance_id', 'workflow_runs', 'instance_id'),
};

/**
 * Platform authority: sign-in, directory, platform roles and platform-wide state. A tenant part never
 * reads them, and only a platform grant's part writes them.
 */
export const PLATFORM_PART_TABLES: readonly string[] = [
  'ai_budget_alerts',
  'apns_keys',
  'auth_identities',
  'authority_grant_leaks',
  'console_email_grace',
  'device_pass_blocks',
  'hook_health',
  'idp_directory_groups',
  'idp_directory_users',
  'idp_dirty',
  'idp_drift',
  'idp_group_intents',
  'idp_group_members',
  'idp_groups',
  'idp_invite_claims',
  'idp_run_lease',
  'idp_scim_tokens',
  'idp_target_state',
  'magic_links',
  'oidc_flows',
  'org_invitation_setups',
  'platform_invitation_setups',
  'platform_invitations',
  'platform_role_grants',
  'retired_scanner_ids',
  'retired_session_ids',
  'status_incidents',
  'user_emails',
  'wallet_logs',
  'wallet_samsung_auth_replays',
  'workbench_token_epochs',
];

/**
 * Platform singletons with no tenant or personal data (a keyset commitment, the NFC tag systems, revision
 * counters, the release gate per provider and mode): any part may read them, and only a platform grant's
 * part writes them.
 */
export const PLATFORM_SHARED_TABLES: readonly string[] = [
  'credential_ref_keyset',
  'nfc_tag_systems',
  'retention_platform_rev',
  'signing_identity_revision_sequence',
  'wallet_provider_releases',
];

/** Platform singletons a tenant part may insert (never update or delete), each with the reason. */
export const PART_SHARED_INSERTS: Readonly<Record<string, string>> = {
  credential_ref_keyset:
    'Insert-once and immutable by trigger (0042); the scan claim initializes it on its own grant.',
};

/**
 * Tables a tenant insert part may write with `INSERT OR REPLACE`. REPLACE evicts whatever row holds a
 * conflicting unique key, so each table's only unique key must be the column the part ties to its own row.
 */
export const PART_REPLACE: Readonly<Record<string, string>> = {
  pass_token_seals: 'Only key is pass_id (0059), named by the tied pass the seal belongs to.',
  pass_auth_seals: 'Only key is pass_id (0065), named by the tied pass the seal belongs to.',
  bundle_token_seals: 'Only key is bundle_id (0059), named by the tied bundle the seal belongs to.',
  join_link_seals: 'Only key is link_id (0091), named by the tied join link the seal belongs to.',
};

/**
 * Platform-or-own rows a part may read (never write) through a tied row that references them, with the
 * trigger that keeps the reference on the tenant's own rows or platform rows.
 */
export const PART_REFS: Readonly<Record<string, { from: string; column: string; reason: string }>> =
  {
    wallet_credentials: {
      from: 'wallet_provider_accounts',
      column: 'credential_source_id',
      reason:
        'wallet_enrolments_source_guard (0112): an own-org or platform source of the same mode.',
    },
  };

/** Org-bearing tables no part writes (append-only or trigger-bound) that a part reads by their org. */
export const PART_READ_ORG: Readonly<Record<string, { mode: boolean }>> = {
  audit_log: { mode: false },
  cli_sessions: { mode: false },
  request_log: { mode: true },
};

/** Tables a part writes with no tenant tie, each with the reason. */
export const PART_EXEMPT: Readonly<Record<string, string>> = {
  counters: 'Opaque rate and usage keys with no tenant column; the caller derives the key.',
  wallet_reissue_steps:
    'Dedupe marks of reissue continuations, keyed by a reissue id with no parent row.',
};
