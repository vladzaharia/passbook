/** Extra statuses a code is raised with, beside its most common one: `CODE status file` (file relative to src/worker). Each is reviewed and deliberate (reason beside it); a new one fails error-catalog.test.ts until it is listed here, so first ask whether it should use the code's usual status or a new code.
 * IDEMPOTENCY_KEY_REUSED is 422 everywhere but the 409 kept for clients that have not pinned PassBook-Version 2026-11-22 (docs/api/versions.json). */
export const EXTRA_STATUS_SITES: readonly string[] = [
  // An add-on id in the path that does not exist is 404; an unknown add-on in an overlay's terms is a field error (422).
  'ADDON_NOT_FOUND 422 modules/billing/service-overlay-prepare.ts',
  // Removing an add-on others depend on is a conflict (409); a plan change whose keep list drops a dependency is a validation error.
  'ADDON_REQUIRED 422 modules/billing/plan-change-addons.ts',
  // A refused badge is 403 on the wire; the grant's stale/staff/org code map is its internal 409 refusal, rethrown as 403.
  'BADGE_NOT_ACCEPTED 409 modules/scan/screen-act.ts',
  'BADGE_NOT_ACCEPTED 409 modules/scan/staff-badge-sign-in.ts',
  // Missing X-Device header is a validation error; the live socket refusing a non-scanner is a 403.
  'DEVICE_REQUIRED 422 modules/scan/guard-api-key.ts',
  // Adding an address another account owns is a conflict; sign-in proving it refuses the claim (403).
  'EMAIL_TAKEN 409 modules/users/emails.ts',
  'IDEMPOTENCY_KEY_REUSED 409 modules/scan/routes-tags.ts',
  // A step that can never succeed is a 409 the workflow treats as permanent; the 502 steps retry.
  'IDENTITY_RUN_INCOMPLETE 409 modules/identities/provision-platform.ts',
  // An upload over the byte cap is 413; a brand image the Images service cannot fit is a field error (422).
  'IMAGE_BYTES 422 modules/orgs/branding.ts',
  // Polaris ID's own refusal is 403; PassBook's rules on a role or adopted group are conflicts (409).
  'IDP_REFUSED 403 modules/idp/errors.ts',
  'IDP_REFUSED 403 modules/idp/setup-run.ts',
  // A screen art upload over the body cap is 413 at the route; a brand image slot over its size is a field error (422).
  'IMAGE_BYTES 422 modules/orgs/branding.ts',
  // A run that is not in a retryable state is 409; a run id the server cannot parse is not found.
  'OPERATION_NOT_RETRYABLE 409 modules/operations/service-act.ts',
  // A missing org in the path is 404; an unknown org named in an incident's audience is a validation error (422).
  'ORG_NOT_FOUND 422 modules/status/incidents-edit.ts',
  'ORG_NOT_FOUND 422 modules/status/incidents.ts',
  'PIN_INVALID 403 modules/me/service-badge-pin.ts',
  // A scanner token that is revoked is 401; pairing a revoked scanner from the console is a conflict.
  'SCANNER_REVOKED 409 modules/scan/pairing-token.ts',
  // Scanner-facing refusals are 403 (the device stops); console actions on the same state are 409/422.
  'SCANNING_SESSION_CLOSED 409 modules/scan/session-hold.ts',
  'SCANNING_SESSION_PAUSED 403 modules/scan/guard-session-admits.ts',
  'SCANNING_SESSION_SETTINGS_INVALID 403 modules/scan/scanning-workspace.ts',
  // Undoing a scan in another mode is forbidden; assigning an event across modes is a validation error.
  'SCAN_MODE_MISMATCH 422 modules/scan/scanner-mode.ts',
  // Changing a PIN with no bound staff session is a conflict; the kiosk lookup refusing a device with no signed-in staff is a 403.
  'STAFF_SIGN_IN_REQUIRED 409 modules/scan/staff-self-pin.ts',
  // A lock the caller may not plan is forbidden (403); a tag found locked beyond the plan at commit is a conflict.
  'TAG_LOCK_FORBIDDEN 409 modules/nfc/tag-write-commit.ts',
  // An archived template named in a body field is a validation error; changing one is a conflict.
  'TEMPLATE_ARCHIVED 422 modules/scan/events-validation.ts',
  'TEMPLATE_ARCHIVED 422 modules/scan/scanner-validation.ts',
  // New content that fails validation is 422 with issues; releasing a stored invalid version is a conflict.
  'VERSION_INVALID 422 modules/templates/version-check.ts',
  // The 503 is the queue consumer asking for a retry; the replay route answers 409.
  'WEBHOOK_STALE_CONTEXT 409 modules/connections/webhook-replay.ts',
];
