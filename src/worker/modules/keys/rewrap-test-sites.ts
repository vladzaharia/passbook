import { ENVELOPE_TABLES } from './rewrap-tables.ts';

const SEALS = ['pass_token_seals', 'pass_auth_seals', 'bundle_token_seals', 'join_link_seals'];
// File (under src/worker) -> the call counts it may have, and the places those calls write. `ephemeral`
// envelopes are opened within a day or one call and never stored. A new call site, in a new file or a
// listed one, fails until it is counted here with its table.
// carrier_seals belongs to the isolated programmer. Its private ring is rotated by rotateCustody.
export const CUSTODY_SITE = 'modules/nfc/carrier-programmer/service.ts';
export const SITES: Record<
  string,
  { calls: Record<string, number>; tables: string[] | 'ephemeral' | 'carrier_seals' }
> = {
  [CUSTODY_SITE]: { calls: { encryptSecret: 5 }, tables: 'carrier_seals' },
  'platform/capability-token.ts': { calls: { encryptSecret: 1, sealToken: 1 }, tables: SEALS },
  'modules/apple/personalize.ts': {
    calls: { encryptSecret: 1 },
    tables: ['pass_personalizations'],
  },
  'modules/apple/push-token-seal.ts': {
    calls: { encryptSecret: 1 },
    tables: ['devices', 'registrations'],
  },
  'modules/workbench/device-pass-push-seal.ts': {
    calls: { encryptSecret: 1 },
    tables: ['device_pass_devices'],
  },
  'modules/bundles/repo-writes.ts': { calls: { sealPart: 2 }, tables: ['bundle_token_seals'] },
  'modules/bundles/service.ts': { calls: { issueToken: 2 }, tables: ['bundle_token_seals'] },
  'modules/connections/file-crypto.ts': {
    calls: { encryptSecret: 1 },
    tables: ['connection_file_keys'],
  },
  'modules/connections/legacy-duplicate.ts': {
    calls: { encryptSecret: 1 },
    tables: ['connection_webhook_retention'],
  },
  'modules/connections/legacy-inbox.ts': {
    calls: { encryptSecret: 1 },
    tables: ['connection_webhook_legacy_sources'],
  },
  'modules/connections/legacy-quarantine.ts': {
    calls: { encryptSecret: 2 },
    tables: ['connection_webhook_retention', 'connection_webhook_legacy_sources'],
  },
  'modules/connections/oauth-flow.ts': { calls: { encryptSecret: 1 }, tables: 'ephemeral' },
  'modules/connections/oauth-tokens.ts': {
    calls: { encryptSecret: 1 },
    tables: ['credentials', 'connection_oauth_history'],
  },
  // R2 objects kept 7 days and purged with the connection; each holds its own KEK version, no row to rewrap.
  'modules/connections/sync-page-store.ts': { calls: { encryptSecret: 1 }, tables: 'ephemeral' },
  'modules/connections/secrets.ts': { calls: { encryptSecret: 1 }, tables: ['credentials'] },
  'modules/connections/webhook-stage-helpers.ts': {
    calls: { encryptSecret: 1 },
    tables: ['connection_webhook_retention'],
  },
  // keys.reseal seals every place again (D19b-03).
  'modules/keys/reseal-signatures.ts': {
    calls: { encryptSecret: 1 },
    tables: ['scan_agreement_acceptances'],
  },
  'modules/keys/reseal-plan.ts': { calls: { encryptSecret: 1 }, tables: [...ENVELOPE_TABLES] },
  'modules/join/links.ts': { calls: { issueToken: 2 }, tables: ['join_link_seals'] },
  'modules/join/repo-links.ts': { calls: { sealPart: 2 }, tables: ['join_link_seals'] },
  'modules/identities/pending-key.ts': { calls: { encryptSecret: 1 }, tables: ['credentials'] },
  'modules/people/card-only.ts': { calls: { encryptSecret: 1 }, tables: ['profile_card_details'] },
  'modules/people/fields.ts': { calls: { encryptSecret: 1 }, tables: ['person_field_versions'] },
  'modules/people/media.ts': { calls: { encryptSecret: 1 }, tables: ['person_field_versions'] },
  'modules/auth/native-service.ts': { calls: { encryptSecret: 1 }, tables: ['auth_native_flows'] },
  'modules/identities/push-key-service.ts': { calls: { encryptSecret: 1 }, tables: ['apns_keys'] },
  'modules/identities/service.ts': { calls: { encryptSecret: 2 }, tables: ['credentials'] },
  'modules/nfc/keyset-seal.ts': {
    calls: { encryptSecret: 2 },
    tables: ['nfc_tag_keys', 'nfc_tag_sun'],
  },
  // The intended and admin keys are places; the session is ephemeral (a minute, never rewrapped).
  'modules/nfc/program-seal.ts': {
    calls: { encryptSecret: 3 },
    tables: ['nfc_tag_programs', 'nfc_tag_admin_keys'],
  },
  'modules/nfc/tag-write-seal.ts': { calls: { encryptSecret: 1 }, tables: ['nfc_tag_writes'] },
  'modules/passes/scan-code-seal.ts': {
    calls: { encryptSecret: 1 },
    tables: ['pass_scan_code_seals'],
  },
  'modules/passes/rolling-keys.ts': { calls: { encryptSecret: 1 }, tables: ['pass_rolling'] },
  'modules/passes/identity-move-state.ts': {
    calls: { encryptSecret: 1 },
    tables: ['pass_personalizations'],
  },
  'modules/passes/create-records.ts': { calls: { sealPart: 2 }, tables: SEALS },
  'modules/passes/create-row.ts': { calls: { issueToken: 2 }, tables: SEALS },
  'modules/passes/credential-transfer.ts': {
    calls: { encryptSecret: 1, issueToken: 1 },
    tables: ['pass_credential_transfer_payloads', 'pass_token_seals'],
  },
  'modules/passes/pass-service-delivery.ts': { calls: { issueToken: 1 }, tables: SEALS },
  'modules/passes/repo-credential-transfer-finish.ts': {
    calls: { issueToken: 1, sealPart: 1 },
    tables: SEALS,
  },
  'modules/passes/repo-credential-transfer.ts': { calls: { sealPart: 1 }, tables: SEALS },
  'modules/passes/repo-pass-grants.ts': { calls: { sealPart: 1 }, tables: SEALS },
  'modules/passes/repo-pass-trusted.ts': { calls: { sealStatement: 1 }, tables: SEALS },
  'modules/sandbox/capture.ts': { calls: { sealBody: 2 }, tables: ['captured_emails'] },
  'modules/sandbox/captured-body.ts': { calls: { encryptSecret: 1 }, tables: ['captured_emails'] },
  'modules/scan/ticket-choice.ts': { calls: { encryptSecret: 1 }, tables: 'ephemeral' },
  'modules/scan/console-cursor.ts': { calls: { encryptSecret: 1 }, tables: 'ephemeral' },
  // R2 objects; the acceptance row holds the KEK version and wrapped DEK, so keys.rewrap moves it.
  'modules/kiosk/signature-store.ts': {
    calls: { encryptSecret: 1 },
    tables: ['scan_agreement_acceptances'],
  },
  'modules/org-scim/token-service.ts': { calls: { encryptSecret: 1 }, tables: ['org_scim_tokens'] },
  'modules/org-sso/service.ts': { calls: { encryptSecret: 1 }, tables: ['org_sso_configs'] },
  'modules/scan/repo-push.ts': { calls: { encryptSecret: 1 }, tables: ['scan_push_subscriptions'] },
  'modules/scan/tag-import-seal.ts': {
    calls: { encryptSecret: 1 },
    tables: ['scan_tag_seal_keys'],
  },
  'modules/scan/offline-seal.ts': {
    calls: { encryptSecret: 1 },
    tables: ['scan_offline_seal_keys'],
  },
  'modules/scan/live-attachment.ts': { calls: { encryptSecret: 1 }, tables: 'ephemeral' },
  'modules/status/checks-health.ts': { calls: { encryptSecret: 1 }, tables: 'ephemeral' },
  'modules/webhooks/secrets.ts': {
    calls: { encryptSecret: 1 },
    tables: ['webhook_endpoint_secrets'],
  },
  'modules/wallet-providers/credential-service.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_credential_versions'],
  },
  'modules/wallet-providers/credential-system-save.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_credential_versions'],
  },
  // Reseals a signer-referenced version in place as its issuer id alone, under the same id and AAD.
  'modules/wallet-providers/signer-copy-scrub.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_credential_versions'],
  },
  'modules/wallet-providers/credential-migrate.ts': {
    calls: { encryptSecret: 2 },
    tables: ['wallet_credential_versions', 'wallet_provider_accounts'],
  },
  'modules/wallet-providers/enrolment-source-key.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_provider_accounts'],
  },
  'modules/wallet-providers/account-service.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_provider_credentials'],
  },
  'modules/wallet-providers/callbacks-ref.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_samsung_fetch_refs'],
  },
  'modules/wallet-providers/callbacks-samsung-issued.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_samsung_callback_receipts'],
  },
  'modules/wallet-providers/callbacks-samsung-live.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_samsung_callback_receipts'],
  },
  'modules/wallet-providers/google-callback-handler.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_google_callback_receipts'],
  },
  'modules/wallet-providers/google-message-seal.ts': {
    calls: { encryptSecret: 1 },
    tables: ['wallet_google_messages'],
  },
  'modules/wallet-providers/instance-claims.ts': {
    calls: { encryptSecret: 2 },
    tables: ['wallet_provider_instance_outcomes'],
  },
};
