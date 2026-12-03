import { SANDBOX_KEY_SCOPES } from '../../../shared/contracts/developer-home.ts';
import { isPlatformScope } from '../../platform/api-scopes.ts';

/** A key a sandbox holds can reach everything a test org can, except minting keys, the terminal scope and the live-only scanning setup scope. */
export const KEY_SCOPES = SANDBOX_KEY_SCOPES.filter((s) => !isPlatformScope(s));

/**
 * What a key must hold for a try token to be made from it. A frozen list, not `KEY_SCOPES` minus exclusions: a scope
 * that joins the mintable set must not make every key made before it unusable (it did, with `logs:read`: each
 * sandbox key made earlier answered 409 for good). A scope may join this list only with a migration marked
 * `-- sandbox-key-backfill` that revokes the live sandbox keys lacking it, so the person makes one that holds it
 * (`tools/sandbox-key-scopes.test.ts` checks, `0347` is the last).
 * `audit:read` and the billing scopes are not asked: the New key sheet's "Full sandbox" preset leaves out
 * `audit:read`, and keys made before the billing scopes lack them. A narrower key never lends its scopes to the
 * Workbench, and the token never has more than a key the person already holds.
 */
export const TRY_REQUIRED_SCOPES: readonly string[] = [
  'passes:read',
  'passes:write',
  'holders:write',
  'templates:read',
  'templates:write',
  'templates:review',
  'templates:publish',
  'messages:write',
  'scans:read',
  'connections:read',
  'connections:write',
  'webhooks:read',
  'webhooks:manage',
  'brand:manage',
  'org:read',
  'org:write',
  'wallet:write',
  'scanning:write',
  'scan-setup:read',
  'nfc:read',
  'nfc:write',
  'logs:read',
  'members:read',
];
