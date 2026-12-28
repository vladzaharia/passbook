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
  // Remove the desk requests that reference staff before their badges, devices and sessions.
  inOrg('profile_requests'),
  inOrg('profile_desk_challenges'),
  inOrg('profile_review_attempts'),
  inOrg('profile_checks'),
  inOrg('passage_receipts'),
  inOrg('passage_commands'),
  inOrg('passage_lanes'),
  inOrg('admission_guest_movements'),
  inOrg('admission_visits'),
  inOrg('admission_unit_debits'),
  inOrg('admission_allocation_receipts'),
  inOrg('admission_allocations'),
  inOrg('admission_party_lines'),
  inOrg('admission_parties'),
  inOrg('admission_preselections'),
  inOrg('admission_guest_invites'),
  inOrg('membership_allowances'),
  inOrg('membership_admission_rules'),
  inOrg('admission_units'),
  inOrg('admission_capacity'),
  inOrg('ticket_reservations'),
  inOrg('event_seats'),
  inOrg('admission_scopes'),
  inOrg('scan_tag_imports'),
  inOrg('scan_tag_seal_keys'),
  inOrg('nfc_sun_authority_receipts'),
  inOrg('nfc_sun_authorities'),
  inOrg('tag_record_activations'),
  inOrg('tag_record_write_holds'),
  inOrg('tag_record_exposures'),
  inOrg('tag_record_issues'),
  inOrg('tag_record_catalogs'),
  inOrg('tag_record_trust'),
  inOrg('person_card_preferences'),
  inOrg('carrier_holder_actions'),
  inOrg('carriers'),
  // The programming station stores its issuer as an opaque reference, including for Test orgs.
  { table: 'carrier_programs', where: 'issuer_ref = ?1' },
  { table: 'revisions', where: passesOf },
  { table: 'pass_transfer_asset_recoveries', where: passesOf },
  inOrg('pass_notes'),
  { ...inOrg('scans'), slices: true },
  inOrg('scan_identifies'),
  inOrg('scan_help_requests'),
  inOrg('scan_kiosk_status'),
  inOrg('scan_kiosk_pauses'),
  // Acceptances first: they point at versions, passes and scanners.
  inOrg('scan_kiosk_handoffs'),
  inOrg('scan_kiosk_handles'),
  inOrg('scanner_type_changes'),
  inOrg('scan_kiosk_lookup_keys'),
  inOrg('pass_quad_codes'),
  inOrg('quad_resets'),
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
  inOrg('nfc_tag_keying'),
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
  // A purged org is no longer an incident's target. The org row stays as a stub, so no cascade does this.
  inOrg('status_incident_orgs'),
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
  // Org sign-on sessions of the org; a person's other sessions are not org data.
  { table: 'sessions', where: 'scope_org_id = ?1' },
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
  inOrg('nfc_tag_jobs'),
  inOrg('nfc_tag_device_caps'),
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
  inOrg('rehearsal_practice'),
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
  // Pass generations and policy pins must stay until the owning pass is gone.
  inOrg('profile_sharing_policies'),
  inOrg('profile_sharing_families'),
  inOrg('credential_subjects'),
  inOrg('test_people'),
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
  inOrg('org_scim_links'),
  inOrg('org_scim_tokens'),
  inOrg('org_sso_domains'),
  inOrg('org_sso_configs'),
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
