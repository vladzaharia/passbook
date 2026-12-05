/**
 * What a purge removes, in the order it removes it. `where` binds the org id as `?1`. A step is one table, or
 * a group that runs in one batch with foreign keys deferred (tables that reference each other). A test reads
 * the migrated schema: every table is a step, removed by a cascade of a step, kept, or not tenant data, and
 * no foreign key points at a table a step has already emptied.
 */
export interface PurgeStep {
  table: string;
  where: string;
  /** Deleted in slices of 1000 rows by rowid (a table that can be large; none of these is WITHOUT ROWID). */
  slices?: true;
  /** Rows stay and these columns are set (`col = NULL, ...`); `where` must skip rows already scrubbed. */
  scrub?: string;
}

const inOrg = (table: string): PurgeStep => ({ table, where: 'org_id = ?1' });
const passesOf = 'pass_id IN (SELECT id FROM passes WHERE org_id = ?1)';
const walletCredentialsOf = (column: string) =>
  `${column} IN (SELECT id FROM wallet_credentials WHERE org_id = ?1)`;
const templatesOf = 'template_id IN (SELECT id FROM templates WHERE org_id = ?1)';

/** Passes go through `deletePassRows`, between the steps before and after them. */
export const PASSES_AT = 'passes';

export const PURGE_STEPS: readonly (PurgeStep | readonly PurgeStep[])[] = [
  { table: 'revisions', where: passesOf },
  { table: 'pass_transfer_asset_recoveries', where: passesOf },
  inOrg('pass_notes'),
  { ...inOrg('scans'), slices: true },
  inOrg('scan_help_requests'),
  inOrg('scan_kiosk_status'),
  // Acceptances first: they point at versions, passes and scanners.
  inOrg('scan_kiosk_handoffs'),
  inOrg('scan_kiosk_handles'),
  inOrg('scanner_type_changes'),
  inOrg('scan_kiosk_lookup_keys'),
  inOrg('pass_guest_codes'),
  inOrg('scan_hosts'),
  inOrg('scan_agreement_acceptances'),
  inOrg('scan_agreement_versions'),
  inOrg('scan_agreements'),
  inOrg('scan_events'),
  inOrg('scan_place_revs'),
  inOrg('scan_offline_reads'),
  inOrg('scan_session_changes'),
  inOrg('scan_offline_state'),
  inOrg('scan_offline_seal_keys'),
  inOrg('roll_calls'),
  inOrg('scan_staff'),
  inOrg('scanners'),
  inOrg('scanning_sessions'),
  inOrg('scan_zones'),
  inOrg('webhook_endpoints'),
  // Connection events have no pass to cascade from.
  inOrg('event_feed'),
  inOrg('webhook_capture_hours'),
  // Before the keys and the org invitations they point at. A claim points at both kinds of invitation, and a
  // rule ends with its org.
  inOrg('idp_group_rules'),
  {
    table: 'idp_invite_claims',
    where:
      'org_invitation_id IN (SELECT id FROM org_invitations WHERE org_id = ?1) OR developer_invitation_id IN (SELECT id FROM developer_invitations WHERE org_id = ?1)',
  },
  inOrg('developer_sponsors'),
  {
    table: 'developer_invite_setups',
    where: 'invitation_id IN (SELECT id FROM developer_invitations WHERE org_id = ?1)',
  },
  inOrg('developer_invitations'),
  inOrg('cli_sessions'),
  inOrg('api_keys'),
  inOrg('outbox'),
  inOrg('captured_emails'),
  {
    table: 'connection_webhook_items',
    where: 'retention_id IN (SELECT id FROM connection_webhook_retention WHERE org_id = ?1)',
  },
  inOrg('connection_webhook_retention'),
  inOrg('connection_webhook_legacy_sources'),
  inOrg('connection_webhook_replays'),
  inOrg('connection_webhook_arrivals'),
  // Files first: connection_files has no cascade to the connection.
  inOrg('connection_file_keys'),
  inOrg('connection_files'),
  inOrg('connection_ops'),
  inOrg('connection_outbound'),
  inOrg('connections'),
  inOrg('bundles'),
  inOrg('broadcasts'),
  inOrg('message_rules'),
  inOrg('nfc_tag_programs'),
  inOrg('nfc_tag_writes'),
  inOrg('nfc_tags'),
  inOrg('nfc_tag_keysets'),
  inOrg('nfc_tag_types'),
  inOrg('pass_import_mappings'),
  inOrg('pass_imports'),
  inOrg('operations'),
  inOrg('pass_bulk_runs'),
  inOrg('pass_bulk_locks'),
  inOrg('pass_views'),
  inOrg('template_imports'),
  inOrg('workflow_runs'),
  inOrg('identity_runs'),
  inOrg('pass_moves'),
  inOrg('pass_event_pass'),
  inOrg('identity_moves'),
  inOrg('pass_live_spans'),
  inOrg('pass_usage'),
  // Bookkeeping: a statement carries its own bounds and zone.
  inOrg('billing_periods'),
  inOrg('usage_periods'),
  inOrg('usage_day_bounds'),
  inOrg('usage_daily'),
  inOrg('ai_images'),
  inOrg('usage_gauge_daily'),
  inOrg('usage_gauge_state'),
  inOrg('ai_run_messages'),
  // The ledger is the platform's record of real spend; only what identifies the org's work goes.
  {
    table: 'ai_runs',
    where:
      'org_id = ?1 AND (principal IS NOT NULL OR idempotency_key IS NOT NULL OR operation_id IS NOT NULL OR draft IS NOT NULL OR proposal IS NOT NULL)',
    scrub:
      'principal = NULL, idempotency_key = NULL, operation_id = NULL, draft = NULL, proposal = NULL',
  },
  inOrg('ai_threads'),
  inOrg('wallet_org_cards'),
  inOrg('idempotency_keys'),
  inOrg('email_suppressions'),
  inOrg('idempotent_requests'),
  { ...inOrg('request_log'), slices: true },
  inOrg('request_log_budget'),
  inOrg('dlq_outcomes'),
  inOrg('org_entitlement_overrides'),
  // Its delete trigger writes scan epochs, which the retention_epochs step below removes.
  inOrg('org_entitlement_grants'),
  inOrg('branding_gc_queue'),
  inOrg('org_reply_to'),
  inOrg('event_pass_bindings'),
  inOrg('event_passes'),
  inOrg('billing_overage'),
  inOrg('billing_overage_alerts'),
  inOrg('billing_purchases'),
  // Before the overlays: an accepted quote points at its overlay.
  inOrg('billing_quotes'),
  inOrg('catalog_overlays'),
  inOrg('billing_subscriptions'),
  inOrg('billing_inbound_events'),
  inOrg('billing_outbox'),
  inOrg('billing_provider_refs'),
  // Payments keep their amounts and ids; the free-text reference goes. Action notes go the same way.
  {
    table: 'billing_payments',
    where: 'org_id = ?1 AND reference IS NOT NULL',
    scrub: 'reference = NULL',
  },
  {
    table: 'billing_statement_actions',
    where: 'org_id = ?1 AND note IS NOT NULL',
    scrub: 'note = NULL',
  },
  // A money record (wallet-38): the credit stays with its amounts; only its free-text note goes.
  {
    table: 'billing_credits',
    where: "org_id = ?1 AND note <> '-'",
    scrub: "note = '-'",
  },
  // Statements and lines stay as money records; only a statement's free-text note goes.
  { table: 'billing_statements', where: 'org_id = ?1 AND note IS NOT NULL', scrub: 'note = NULL' },
  inOrg('billing_accounts'),
  inOrg('data_requests'),
  inOrg('holder_suppressions'),
  inOrg('retention_floors'),
  // After the overrides: removing one writes an epoch.
  inOrg('retention_epochs'),
  inOrg('org_exports'),
  { table: 'settings', where: "scope = 'org:' || ?1" },
  { table: PASSES_AT, where: 'org_id = ?1' },
  inOrg('signing_identities'),
  inOrg('credentials'),
  {
    table: 'magic_links',
    where: 'invitation_id IN (SELECT id FROM org_invitations WHERE org_id = ?1)',
  },
  {
    table: 'org_invitation_setups',
    where: 'invitation_id IN (SELECT id FROM org_invitations WHERE org_id = ?1)',
  },
  inOrg('org_memberships'),
  inOrg('org_invitations'),
  inOrg('template_release_reissues'),
  [
    {
      table: 'template_approvals',
      where: 'candidate_id IN (SELECT id FROM template_candidates WHERE org_id = ?1)',
    },
    inOrg('template_release_revocations'),
    inOrg('template_releases'),
    inOrg('wallet_provider_projection_evidence'),
    inOrg('wallet_provider_projection_evidence_history'),
    inOrg('template_candidates'),
    inOrg('wallet_samsung_tombstones'),
    {
      table: 'wallet_google_callback_replays',
      where: 'account_id IN (SELECT id FROM wallet_provider_accounts WHERE org_id = ?1)',
    },
    inOrg('wallet_enrolment_events'),
    inOrg('wallet_provider_account_events'),
    inOrg('wallet_provider_credentials'),
    { table: 'wallet_credential_checks', where: walletCredentialsOf('credential_id') },
    { table: 'wallet_credential_events', where: walletCredentialsOf('credential_id') },
    inOrg('wallet_provider_accounts'),
    { table: 'wallet_credential_versions', where: walletCredentialsOf('credential_id') },
    inOrg('wallet_credentials'),
  ],
  { table: 'template_version_extra_sets', where: templatesOf },
  { table: 'template_version_extras', where: templatesOf },
  { table: 'template_version_hashes', where: templatesOf },
  inOrg('templates'),
  inOrg('brands'),
];

const MONEY_RECORD =
  'money record: kept 7 years after the purge (wallet-38); deleted by billing.money_retention';

/** The stub: rows a purge leaves, each with the reason. The org row itself is scrubbed, never deleted. */
export const PURGE_KEEP: Readonly<Record<string, string>> = {
  orgs: 'the stub: id, slug and status stay so the slug cannot be reused and the history has an anchor',
  audit_log: 'kept for retention.auditDays; the audit retention job removes it',
  retention_receipts: 'deletion evidence: counts and a digest, never content',
  retention_receipt_anchors: 'the anchor of the receipt chain',
  retention_holds: 'a hold cannot be deleted while its org exists; released before a purge starts',
  pass_credential_tombstones: 'revocation evidence: refs only, no personal data',
  identity_handles: 'a handle is reserved forever: no reuse after a purge',
  ai_runs:
    'assistant run ledger: cost and usage the platform budget counts, scrubbed of draft, proposal and keys',
  ai_run_turns: 'assistant call ledger: usage and cost only',
  billing_credits: MONEY_RECORD,
  billing_statements: `${MONEY_RECORD}; its note is scrubbed`,
  billing_statement_lines: `${MONEY_RECORD}; lines hold no free text`,
  billing_credit_applications: MONEY_RECORD,
  billing_invoices: MONEY_RECORD,
  billing_payments: `${MONEY_RECORD}; its reference is scrubbed`,
  billing_statement_actions: `${MONEY_RECORD}; its note is scrubbed`,
  wallet_google_issuers:
    'an issuer claim is permanent: no reuse after a purge without proof of ownership',
  org_entitlements:
    'the stub keeps its plan row: a trigger refuses deleting it while the org exists',
  scan_retention_seals:
    'signed deletion evidence for the scan retention audit: ids, mode and a MAC, no content; a seal leaves only with a signed purge, which the scans step writes once the scans of the org are gone',
  scan_retention_purges: 'the signed purge of a seal: sequence numbers and a MAC, no content',
  scan_retention_purged: 'the sequence lookup of a signed purge: numbers only',
  developer_sandboxes:
    "the one-per-person record: ids and times only, so a closed sandbox is not made again; a trigger refuses deleting it until the org is closed, and a person's own delete then removes it",
};

/** Tables with no tenant rows. The authority tables (grants live inside one batch and are swept) count as well. */
export const PURGE_NOT_TENANT: Readonly<Record<string, string>> = {
  apns_keys: 'platform push key',
  scan_retention_checkpoints: 'platform audit checkpoints, no org_id',
  billing_linkage_findings: 'platform billing review across orgs, no org_id',
  catalog_versions: 'platform billing catalog, no org',
  entitlement_value_ranks: 'platform rank table, no org_id',
  catalog_plans: 'platform billing catalog, no org',
  catalog_plan_values: 'platform billing catalog, no org',
  catalog_meters: 'platform billing catalog, no org',
  catalog_addons: 'platform billing catalog, no org',
  catalog_addon_plans: 'platform billing catalog, no org',
  catalog_event_passes: 'platform billing catalog, no org',
  catalog_rows: 'platform billing catalog, no org',
  catalog_switches: 'platform billing catalog, no org',
  catalog_publish_runs: 'platform billing catalog publish runs, no org',
  catalog_publish_holds: 'platform billing catalog publish holds, no org',
  device_pass_blocks: 'a platform control on one developer, removed with the user',
  wallet_sa_keys: 'platform service-account key inventory',
  ai_budget_alerts: 'platform assistant budget alerts, no org',
  wallet_provider_releases: 'platform release state of each provider and mode, no org',
  auth_identities: 'user sign-in',
  auth_native_flows: 'app sign-in handoffs, no org, swept in minutes',
  key_reseal_marks: 'platform reseal scratch, no org, lives inside one batch',
  authority_grant_leaks: 'grant bookkeeping',
  counters: 'rate-limit windows',
  console_email_grace: 'users who keep the console by email until the cutover',
  credential_ref_keyset: 'platform keyset',
  wallet_reissue_steps: 'reissue continuation dedupe, no tenant column, purged after 3 days',
  oidc_flows: 'sign-in flows',
  platform_invitation_setups: 'platform invitation signup token ids, no org',
  platform_invitations: 'platform invitations to Polaris ID groups, no org',
  platform_role_grants: 'platform admin grants of developer or support, no org',
  pass_transfer_asset_gc: 'retired storage keys, collected by the transfer asset sweep',
  hook_health: 'platform cron and queue hook health, no org',
  idp_dirty: 'Polaris ID drain queue, keyed by subject',
  idp_directory_groups: 'Polaris ID SCIM mirror: opaque ids and flags',
  idp_directory_users: 'Polaris ID SCIM mirror: opaque ids and flags',
  idp_drift: 'Polaris ID differences by subject and target',
  idp_group_members: 'Polaris ID group members by subject, no org',
  idp_groups: 'Polaris ID custom groups, platform level',
  idp_scim_tokens: 'Polaris ID SCIM receiver token hashes, platform level',
  idp_group_intents: 'Polaris ID custom groups about to be created, platform level',
  idp_run_lease: 'Polaris ID sync run locks by name',
  idp_target_state: 'Polaris ID projection cache by subject and target',
  idp_users_member: 'Polaris ID users group members PassBook added, by subject',
  entitlement_preset_meta: 'platform plan presets',
  entitlement_presets: 'platform plan presets',
  nfc_tag_systems: 'platform tag system registry',
  retention_platform_rev: 'platform setting revision',
  retired_api_key_ids: 'retired ids, never reused',
  retired_scanner_ids: 'retired ids, never reused',
  retired_session_ids: 'retired ids, never reused',
  sessions: 'user sessions, not org data',
  signing_identity_revision_sequence: 'platform sequence',
  status_incidents: 'platform incident notes for the public status page',
  template_version_tombstones: 'retired ids, never reused',
  user_emails: 'user accounts',
  user_tours: 'per-person console tour progress, no org; removed with the user',
  users: 'user accounts',
  wallet_logs: 'platform device log posts',
  wallet_samsung_auth_replays: 'replay guard of the platform callback',
  workbench_token_epochs:
    'Workbench token generation of a user session: no org, ends with the session',
};

/**
 * R2 prefixes that belong to one org: prints, branding, template files, assistant run images, pass import sheets, connection files, exports and member
 * photos. Pass files go with the pass rows, staged template uploads by upload id (`purgeUploads`).
 */
export const orgPrefixes = (orgId: string): string[] => [
  `prints/${orgId}/`,
  `orgs/${orgId}/`,
  `templates/${orgId}/`,
  `uploads/pass-imports/${orgId}/`,
  `uploads/connection-files/${orgId}/`,
  `uploads/connection-sync/${orgId}/`,
  `exports/${orgId}/`,
  `member-photos/${orgId}/`,
  `pass-art/${orgId}/`,
  `assistant-images/${orgId}/`,
];
