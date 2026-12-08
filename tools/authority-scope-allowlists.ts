// Reviewed exceptions to the authority-scope lint (tools/authority-scope.ts). Every entry needs a reason.

/** Reviewed `OR REPLACE` sites (section 1.3). Anything else needs an entry in the design doc first. */
export const REPLACE_ALLOWLIST: Record<string, string> = {
  'src/worker/modules/delivery/repo-devices.ts':
    'push_results: per-outbox result keyed (outbox_id, device_id), holds no authority',
};

/**
 * A reviewed file and the exact raw writes it may hold, one `table:fingerprint` per statement (the
 * fingerprint hashes the statement with comments and whitespace normalized away, constants
 * (same-file or imported from a file in the tree) inlined into `${...}`, other interpolations kept as text, and `+ ...` tails joined on; `@use` marks each
 * further call site of a constant that holds a statement, in its own file or one that imports it). A new
 * statement, or an edited one (a widened WHERE, another column), shows as a diff in
 * authority-scope-pins.generated.json (`npm run gen` writes it, nobody edits it); the reviewer reads the diff.
 * This file holds only the file membership and the reason. `--pins` prints the current pins.
 */
export interface RawWriteEntry {
  reason: string;
}

/**
 * Files whose remaining raw writes to a guarded table are reviewed and intended. Each needs a reason that
 * names why no grant principal exists or applies. Everything else is a finding.
 */
export const RAW_WRITE_ALLOWLIST: Record<string, RawWriteEntry> = {
  'src/worker/modules/prints/repo-claims.ts': {
    reason:
      'the public add-to-phone claim by print code: the printed code is the bearer and no principal exists; it marks one unclaimed active print in the same batch that writes its grant',
  },
  'src/worker/modules/orgs/repo-branding.ts': {
    reason:
      'branding_dirty_at is volatile bookkeeping for the branding reissue debounce, not an authority column',
  },
  'src/worker/modules/auth/repo-sessions.ts': {
    reason:
      "sign-in creates the session (no principal exists yet); idle slide is on the allowlist; sign-out revokes the caller's own session; the Polaris ID sync ends sessions whose role the owner took away, and moves that person's access revision so the keys they made as an admin end (a system job, no principal); turning break-glass off or rotating its token ends the break-glass sessions (amr = 'breakglass' only, a system check with no principal); ending a person's sessions or rebinding a staff link ends the live tag job of the device it revokes (D15, pinned to the job id and state, no principal); ending a person's org sign-on access after their membership in an org ended revokes that user's org_sso rows, staff-link scanners and their live tag jobs for that org (a system step, fenced to the user and org in SQL)",
  },
  'src/worker/modules/auth/repo-org-sso-session.ts': {
    reason:
      "the org sign-on callback creates the person's org_sso session (no principal exists yet) in one INSERT that re-checks the config, domain, identity and user in the same statement",
  },
  'src/worker/modules/auth/repo.ts': {
    reason:
      'sign-in finds or creates the user, stamps last login and settles an unproven primary address (#73) before any principal exists',
  },
  'src/worker/modules/me/repo.ts': {
    reason: 'a user edits their own primary email under their own session',
  },
  'src/worker/modules/idp/invitations/repo-writes.ts': {
    reason:
      'invitation setup, claim and accept: the invitation secret (with a strong session, to accept) is the authority and the person holds no membership, so no grant principal exists; every statement is fenced in SQL by the invitation being open and, to accept, by one gate update that the rest key on in a batch that rolls back whole',
  },
  'src/worker/modules/idp/invitations/repo-provision-accept.ts': {
    reason:
      'a provision accept joins or makes an org for a person who holds no membership yet, so no grant principal exists; the secret with a strong session holding the invited address is the authority, every statement is fenced in SQL by the invitation being open and its creator still a live platform admin, and one gate update the rest key on rolls the batch back whole',
  },
  'src/worker/modules/settings/repo.ts': {
    reason: 'system-scope job values (cron runs, identity checks); the settings routes use grants',
  },
  'src/worker/modules/users/repo.ts': {
    reason:
      'primary-email change and email removal behind the admin route (requireAdmin session); status changes are platform.user.* grants',
  },
  'src/worker/modules/channels/repo.ts': {
    reason:
      'pass_channel_copies is insert-once evidence written where a copy is delivered (bearer link or Apple device); it grants nothing and no tenant principal exists there',
  },
  'src/worker/modules/scan/repo-scans.ts': {
    reason:
      "release, fail, quarantine and retention purge of the actor's own server-minted claim row: they run after authority is revoked and only close a claim; a scan takes effect only through scan.* grants. Also the daily test-mode window of staff notes (pass_notes by age), a platform job with no principal",
  },
  'src/worker/modules/scan/repo-act-claim.ts': {
    reason:
      "reopen, quarantine and fail of the actor's own claim generation after a key collision, still fenced by the claim authority predicate; a fresh claim is the org_mode.scan.claim upsert. Also the offline and identify flags on a done scan a queued read produced (set once, not authority)",
  },
  'src/worker/modules/scan/repo-gate-recovery.ts': {
    reason:
      'server-side recovery of a crashed claim: quarantines the claim and restores only gate and presence snapshots that still match what the crashed scan wrote; it runs from the recovery job (or once per collision) and takes no actor authority',
  },
  'src/worker/modules/scan/repo-counts.ts': {
    reason:
      'scan_events.expected is an idempotent cache fill on a GET (volatile, derived from the guarded event config_epoch); it is not authority',
  },
  'src/worker/modules/events/repo.ts': {
    reason:
      'pass_events is an append-only ledger written by recordPassEvent; WP5b owns the grant conversion',
  },
  'src/worker/modules/apple/repo-events.ts': {
    reason:
      'device.fetched ledger rows from the Apple device protocol, fenced in SQL by the credential serial and generation; the device principal has no ledger purpose',
  },
  'src/worker/modules/passes/repo-remove-compensate.ts': {
    reason:
      "exact-state compensation of this request's own removal claim (must run after authority is revoked) and claims for trusted callers without tenant authority: fixtures and service tests, and the deferred runs (pass import undo, bulk run remove), whose claim carries the starter's proof in the same UPDATE; routes take the grants in repo-remove.ts",
  },
  'src/worker/modules/passes/repo-pass-trusted.ts': {
    reason:
      'link rotation, refresh claim, soft delete and the re-MAC of a stored token MAC under a new root (cron tokens.remac: a token_remac_marks or bundle_remac_marks row, the CAS update and the mark removal in one batch; a join link or bundle token is one CAS update) for callers with no tenant authority (holder refresh, fixtures, service tests); tenant requests take repo-pass-grants.ts',
  },
  'src/worker/modules/passes/repo-connection-state.ts': {
    reason:
      'sync_error_code is volatile bookkeeping stamped by connection sync behind a full pass and release snapshot',
  },
  'src/worker/modules/passes/repo-history-assets.ts': {
    reason:
      'exact-state rollback of an asset write after a failed rebuild, and trusted callers; tenant writes take replaceAssetGranted',
  },
  'src/worker/modules/passes/repo-history-image.ts': {
    reason:
      'commitImageMutation advances link_generation only for the exact-state rollback paths of asset and member photo writes and trusted callers; tenant writes take replaceAssetGranted and replaceMemberPhotoGranted',
  },
  'src/worker/modules/passes/repo-member-photo.ts': {
    reason:
      "exact-state compensation of this request's own photo write (after authority may be revoked) and trusted callers; tenant writes take replaceMemberPhotoGranted",
  },
  'src/worker/modules/passes/repo-ops-retention.ts': {
    reason:
      'retention purge of a soft-deleted pass past its grace period: server-selected ids behind a keyset commitment and scan retention proof, no principal',
  },
  'src/worker/modules/passes/repo-transfer-asset-gc.ts': {
    reason:
      'the transfer asset sweeper (no principal): GC of retired server-minted r2 keys, and recovery of an expired image stage that restores the exact staged pass_assets / member_photos row (UPDATE ... AS a|m, INSERT) and advances passes.link_generation, only while the stage still matches its pass incarnation and no transfer is pending',
  },
  'src/worker/modules/webhooks/repo-delivery-state.ts': {
    reason:
      'the capture of a signed request on a capture endpoint (developer org, Test; the triggers hold it to its own org, 600 an hour and 200 per endpoint), lane claim, attempt, retry, finish and cancel bookkeeping for deliveries created by the pass_events trigger (the trigger and composite FKs are the authority), plus the endpoint health and status writes no trigger authorizes (consecutive_failures, failing_since, last_success_at, lane_token, status = disabled with its cancel and audit row, and the delete of a Zapier-owned endpoint that answered 410, with its audit row); no tenant principal at send time. Only webhooks/{deliver,dispatch,jobs,kick}.ts may import it (check-sizes boundary)',
  },
  'src/worker/modules/webhooks/repo-retention.ts': {
    reason:
      'daily purge of event_feed, deliveries and attempts per retention plan scope (held events excluded, receipt in the same batch), expired secrets, and test captures past 7 days with their hourly counters; platform job',
  },
  'src/worker/modules/delivery/repo-outbox-processing.ts': {
    reason:
      'outbox lease, retry and finish bookkeeping for a row already authorized at queue time, (the outbox retention purge moved to retention/repo-sweep.ts); the provider boundary is a grant (repo-provider-attempt.ts)',
  },
  'src/worker/modules/delivery/repo-binding.ts': {
    reason:
      'outbox lease check, provider acceptance and uncertain-outcome settlement for a leased row; no principal acts on it',
  },
  'src/worker/modules/delivery/repo-devices.ts': {
    reason:
      'push device outcomes (outbox cancel, pass_events) written while delivering a leased push',
  },
  'src/worker/modules/delivery/repo-issuance-recovery.ts': {
    reason:
      'issuance delivery retry deferral and stale cancellation by the scheduler; cancelling cannot widen authority',
  },
  'src/worker/modules/sandbox/repo.ts': {
    reason:
      'daily test-data retention purge (captured_emails, bundles); a platform job with no tenant principal',
  },
  'src/worker/modules/retention/repo-sweep.ts': {
    reason:
      'the daily retention sweep (platform job, no principal) deletes server-selected rowids of live scans, live pass events, finished outbox rows, ended roll calls and staff notes (with the scans window, holds honoured) and photos of voided or removed passes (member_photos, by pass id); each delete repeats the class condition, scope and hold check, and runs only while the receipt that records it exists in the same batch',
  },
  'src/worker/modules/retention/repo-receipts.ts': {
    reason:
      'retention receipts and their anchors are append-only bookkeeping of platform jobs and the erasure finisher (no principal): a MAC-chained row per delete run, and the 6-year trim that moves the MACed anchor forward first; table triggers refuse update and early delete',
  },
  'src/worker/modules/keys/repo-rewrap-captures.ts': {
    reason:
      'cron keys.rewrap replaces the packed envelope header of a captured test email in place (the body is never read), a compare-and-set on the header it read; cron keys.reseal (D19b-03) replaces each sealed body with the same plaintext under a fresh DEK, a compare-and-set on both bodies it read and refused while a forward holds the row; platform jobs with no tenant principal (docs/design/authority-epochs.md, 7.2)',
  },
  'src/worker/modules/keys/repo-reseal.ts': {
    reason:
      'cron keys.reseal (D19b-03) replaces a whole envelope (kek_version, iv, wrapped_dek, ciphertext) with the same plaintext sealed under a fresh DEK and AAD, a compare-and-set on the envelope it read, and marks it in key_reseal_marks for the immutability triggers (0351); it claims its own system settings cursor (keys.resealCursor) so overlapping runs record one start; platform job with no tenant principal, and no authority column changes (docs/design/authority-epochs.md, 7.2)',
  },
  'src/worker/modules/passes/repo-rolling-reseed.ts': {
    reason:
      'job passes.rolling_reseed swaps in a fresh seed under the current master (compare-and-set on org, mode, handle_ref and key_version); platform job with no tenant principal, clears the marks through the handle_ref trigger, and no authority column changes',
  },
  'src/worker/modules/keys/repo-rewrap.ts': {
    reason:
      'cron keys.rewrap moves an envelope to the newest KEK (kek_version and wrapped_dek only), a compare-and-set on the envelope it read; platform job with no tenant principal, and no authority column changes (docs/design/authority-epochs.md, 7.2)',
  },
};

/** Files that build a write whose table is interpolated or concatenated. Each says what fixes the table. */
export const DYNAMIC_WRITE_ALLOWLIST: Record<string, string> = {
  'src/worker/platform/batched.ts':
    'deleteInBatches takes its table from the caller; a call that names a guarded table is a raw-guarded-write finding at the call site',
  'src/worker/platform/db.ts':
    'casUpdate takes its table from the caller (identifier-checked); a call that names a guarded table is a raw-guarded-write finding at the call site',
  'src/worker/modules/developer/repo-reset.ts':
    "a sandbox reset deletes Test rows of the person's own developer org from the fixed RESET_TABLES list (a constant keyed object, never a request value); every statement repeats RESETTING: developer org, active, sandbox open and owned, the reset's stamp the track start, no hold",
  'src/worker/modules/org-lifecycle/repo-purge.ts':
    'the org purge (platform job, no principal) deletes the tables of PURGE_STEPS; every delete repeats the closed, in-purge and no-hold test, and a schema test proves each table is a step, a cascade of one, kept or not tenant data',
  'src/worker/modules/passes/repo-credential-transfer.ts':
    'deviceRows builds a writePart: buildPart lints the expanded target at runtime (one target, no guarded table, tenant and pass ties)',
  'src/worker/platform/repo-capability-token.ts':
    'the target is one of the four seal tables in the constant SEALS, keyed by purpose; sealPart builds writeParts that buildPart lints at runtime, and sealStatement writes the seal of the owner row it selects, under that row’s org',
};

/**
 * `rawCheck` existence tests over a tenant table that carry no tenant term, keyed `file#table`. A new one
 * uses `tenantCheck` with `{org}`. Each entry names what ties the row to the grant's tenant instead.
 */
export const UNTENANTED_CHECK_ALLOWLIST: Record<string, string> = {
  'src/worker/modules/developer/repo-grants.ts#developer_sandboxes':
    "the owner's own close: the check asks that the person has a sandbox, and the grant's org write is pinned to the org id the service read for that person",
  'src/worker/modules/developer/repo-grants-reset.ts#orgs':
    "the reopen window: the check reads the one org row by the id the service read from the person's own sandbox, and the same grant's org write is pinned to that id",
  'src/worker/modules/developer/repo-grants-reset.ts#developer_sandboxes':
    "the owner's own reset or reopen: the check names the org id the service read from the person's own sandbox row and the person's user id, and the grant's writes are pinned to that same org id",
  'src/worker/modules/passes/repo-authority.ts#api_keys':
    "capabilityChecks: k.id is the grant's own API-key principal (the same authority object), which the actor row resolves in its tenant",
  'src/worker/modules/passes/repo-authority.ts#org_memberships':
    "membershipCapability: m.id is the grant's own membership principal, which the actor row resolves in its tenant",
  'src/worker/modules/connections/repo-grants.ts#connection_webhook_retention':
    'itemReleaseMatches: every caller adds retentionIs (exactlyOne in the tenant) for the same retention row',
  'src/worker/modules/connections/repo-grants.ts#workflow_runs':
    'workflowTracked: the server-minted sync run of a connection the same grant pins with connectionIs',
  'src/worker/modules/connections/repo-webhook-item-claims.ts#connection_webhook_retention':
    'the release snapshot of the retention row the same grant pins with retentionIs',
  'src/worker/modules/connections/repo-webhook-replay.ts#connection_webhook_retention':
    'the state of the retention row the same grant pins with retentionIs',
  'src/worker/modules/connections/repo-webhook-resolve.ts#connection_webhook_retention':
    'the state of the retention row the same grant pins with retentionIs',
  'src/worker/modules/sandbox/repo-capture.ts#outbox':
    "the payload of the outbox row this capture leased; the delivery grant's checks pin its pass with rowIs",
  'src/worker/modules/delivery/repo-delivery-checks.ts#pass_issuance_deliveries':
    'issuanceLineageCheck: the issuance of a pass the delivery grant pins to the tenant (rowIs passes or the binding checks)',
  'src/worker/modules/delivery/repo-delivery-checks.ts#passes':
    'issuanceLineageCheck: the pass the delivery grant pins to the tenant (rowIs passes or the binding checks)',
  'src/worker/modules/delivery/repo-delivery-checks.ts#pass_credential_transfers':
    'issuanceLineageCheck: the transfer the issuance row names, of a pass pinned to the tenant',
  'src/worker/modules/scan/repo-scan-checks.ts#scanners':
    'deviceAwakeCheck: the scanner scanActorChecks pins to the tenant with rowIs in the same grant',
  'src/worker/modules/scan/repo-scan-checks.ts#scanning_sessions':
    'sessionAcceptsTemplateCheck: the session scanActorChecks pins to the tenant with rowIs in the same grant',
  'src/worker/modules/passes/repo-create-checks.ts#template_releases':
    'releaseSnapshotCheck: the release createGrant also checks with releaseHead and releaseOrgCheck, which tie it to the tenant (or the platform head)',
};
