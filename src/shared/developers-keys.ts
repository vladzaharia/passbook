import {
  auditScopeAllowed,
  LIVE_ONLY_SCOPES,
  MINTABLE_SCOPES,
  PLATFORM_KEY_SCOPES,
  TEMPLATE_ACT_AS_SCOPES,
  TEST_ONLY_SCOPES,
} from './contracts/api-keys.ts';
import type { Mode } from './contracts/common.ts';
import { SANDBOX_KEY_SCOPES } from './contracts/developer-home.ts';
import type { OrgCapability } from './contracts/org-membership.ts';

/**
 * What a key is for, as scopes. One map for the portal's New key sheet and Admin's scope list: a preset is only
 * offered when every scope in it fits under the ceiling the caller holds.
 */
export const KEY_PRESETS = [
  { id: 'issue', label: 'Issue passes', scopes: ['passes:read', 'passes:write', 'templates:read'] },
  {
    id: 'read',
    label: 'Read only',
    scopes: ['passes:read', 'templates:read', 'scans:read', 'connections:read'],
  },
  { id: 'webhooks', label: 'Webhooks', scopes: ['webhooks:manage'] },
  {
    id: 'support',
    label: 'Holder support',
    scopes: ['passes:read', 'holders:write', 'messages:write'],
  },
  {
    id: 'messages',
    label: 'Messages',
    scopes: ['messages:write', 'passes:read', 'templates:read'],
  },
  {
    id: 'sync',
    label: 'Import and sync (no secrets)',
    scopes: [
      'connections:read',
      'connections:write',
      'passes:read',
      'passes:write',
      'holders:write',
    ],
  },
  {
    id: 'integrations',
    label: 'Integrations (no secrets)',
    scopes: ['connections:read', 'connections:write', 'webhooks:manage'],
  },
  { id: 'templates', label: 'Template authoring', scopes: ['templates:read', 'templates:write'] },
  /** Review and publish work in Test only: a Live key may request review, never release. */
  {
    id: 'release',
    label: 'Release templates',
    scopes: ['templates:read', 'templates:write', 'templates:review', 'templates:publish'],
  },
  /** Reads the organization's audit log: a Live key (or a sandbox key); a key never gets it from a role. */
  { id: 'audit', label: 'Audit', scopes: ['audit:read'] },
  { id: 'brand', label: 'Brand', scopes: ['brand:manage', 'org:read'] },
  {
    id: 'scanner-setup',
    label: 'Scanner setup',
    scopes: ['scanning:write', 'scan-setup:read', 'scans:read'],
  },
  /** Acts as terminals the key is bound to, so only an organization service key holds it. */
  { id: 'till', label: 'Till', scopes: ['scans:write', 'scans:read', 'passes:read'] },
  /** Minted by a Zapier connection's setup, bound to that connection: never offered in the New key sheet. */
  { id: 'zapier', label: 'Zapier', scopes: ['zapier:hooks'], bound: 'connection' },
] as const;
export type KeyPresetId = (typeof KEY_PRESETS)[number]['id'];

/** The portal adds the whole ceiling to the presets: every scope a sandbox key may hold. */
export const FULL_SANDBOX = { id: 'full', label: 'Full sandbox' } as const;

/**
 * Admin's last preset: everything a key can hold except key minting, the terminal scope, the credential scopes and the
 * audit log (those are ticked on purpose, never by a preset), and, in Live, the Test-only scopes. It does include
 * `nfc:read` and `nfc:write` (owner decision: full means full); roles and `ROLE_PRESETS` never carry them.
 */
export function fullAccess(mode: Mode) {
  return {
    id: 'full',
    label: 'Full access',
    scopes: SANDBOX_KEY_SCOPES.filter(
      (s) => s !== 'audit:read' && s !== 'billing:write' && (mode === 'test' || !isTestOnly(s)),
    ),
  } as const;
}

const isPlatformKeyScope = (s: string): s is (typeof PLATFORM_KEY_SCOPES)[number] =>
  (PLATFORM_KEY_SCOPES as readonly string[]).includes(s);
const isLiveOnly = (s: string) => (LIVE_ONLY_SCOPES as readonly string[]).includes(s);
const isTestOnly = (s: string) => (TEST_ONLY_SCOPES as readonly string[]).includes(s);
/** Scopes that belong to one organization: the key dialog hides them for a platform key and the server refuses them. */
export const ORG_ONLY_SCOPES: readonly string[] = [
  'org:write',
  'org:sso',
  'wallet:write',
  'audit:read',
  'logs:read',
  'billing:read',
  'billing:write',
  'screen-art:write',
  'data-requests:read',
  'data-requests:write',
  'nfc:read',
  'nfc:write',
  'members:read',
  ...TEMPLATE_ACT_AS_SCOPES,
];

/** The capability each mintable scope exercises (`scopeCapability` in the Worker; a test keeps them equal). */
export const MINTABLE_SCOPE_CAPABILITY: Record<
  Exclude<(typeof MINTABLE_SCOPES)[number], (typeof PLATFORM_KEY_SCOPES)[number]>,
  OrgCapability
> = {
  'passes:read': 'passes:read',
  'passes:write': 'passes:operate',
  'holders:write': 'passes:operate',
  'templates:read': 'templates:read',
  'templates:write': 'templates:author',
  'templates:review': 'templates:review',
  'templates:publish': 'templates:publish',
  'messages:write': 'messages:manage',
  'scans:read': 'scanning:read',
  'scans:write': 'passes:operate',
  'connections:read': 'integrations:read',
  'connections:write': 'integrations:manage',
  'connections:credentials': 'integrations:manage',
  'webhooks:read': 'integrations:read',
  'webhooks:manage': 'integrations:manage',
  'zapier:hooks': 'integrations:manage',
  'brand:manage': 'org:manage',
  'identities:write': 'org:manage',
  'org:read': 'org:read',
  'org:write': 'org:manage',
  'org:sso': 'org:manage',
  'wallet:write': 'integrations:manage',
  'scanning:write': 'scanning:manage',
  'screen-art:write': 'scanning:manage',
  'scan-setup:read': 'scanning:read',
  'scanning:admin': 'org:manage',
  'nfc:keys': 'org:manage',
  'nfc:program': 'org:manage',
  'nfc:read': 'passes:read',
  'nfc:write': 'passes:operate',
  'api-keys:write': 'integrations:manage',
  'audit:read': 'audit:read',
  'logs:read': 'logs:read',
  'members:read': 'members:read',
  'members:write': 'members:manage',
  'billing:read': 'billing:read',
  'billing:write': 'billing:manage',
  'data-requests:read': 'passes:read',
  'data-requests:write': 'org:manage',
  'assistant:run': 'templates:author',
};

/**
 * The scopes a key of this kind and mode may hold for this creator: a personal or platform key never takes the terminal
 * scope, a platform key none of an organization's setup, template or audit scopes, a Live key neither review nor release,
 * a Test key no audit log, and a member's key never exceeds their capabilities (`null`: a platform admin, no cap).
 */
export function holdableScopes(
  kind: 'service' | 'personal' | 'platform',
  capabilities: readonly OrgCapability[] | null,
  mode: Mode = 'live',
  developerOrg = false,
): string[] {
  return MINTABLE_SCOPES.filter(
    (s) =>
      // The key dialog offers organization scopes only; a Platform key is made through the API until it learns the other flavour.
      !isPlatformKeyScope(s) &&
      (kind === 'service' || s !== 'scans:write') &&
      // The Zapier key is minted by its connection's setup and bound to it, never chosen.
      s !== 'zapier:hooks' &&
      (kind !== 'platform' || !ORG_ONLY_SCOPES.includes(s)) &&
      (mode === 'test' || !isTestOnly(s)) &&
      (mode === 'live' || !isLiveOnly(s)) &&
      (kind !== 'personal' || !isLiveOnly(s)) &&
      (s !== 'audit:read' || auditScopeAllowed(mode, developerOrg)) &&
      (capabilities === null || capabilities.includes(MINTABLE_SCOPE_CAPABILITY[s])),
  );
}

/** Admin's presets for a key: those the creator can hold, then Full access when all of it fits. */
export function adminPresets(ceiling: readonly string[], mode: Mode = 'live') {
  const all = presetsWithin(ceiling);
  const full = fullAccess(mode);
  return full.scopes.every((s) => ceiling.includes(s)) ? [...all, full] : all;
}

/** The preset whose scopes are exactly `scopes` (any order), else null. */
export function selectedPreset<P extends { scopes: readonly string[] }>(
  presets: readonly P[],
  scopes: readonly string[],
): P | null {
  return (
    presets.find(
      (p) => p.scopes.length === scopes.length && p.scopes.every((s) => scopes.includes(s)),
    ) ?? null
  );
}

/** Expiry choices for a personal key (the server's limit is 90 days). */
export const KEY_EXPIRY_DAYS = [1, 7, 14, 30, 60, 90] as const;

/** A roll keeps the old key working this long beside the new one. */
export const ROLL_OVERLAP_HOURS = 1;

/** The presets whose scopes all fit under `ceiling`. */
export function presetsWithin(ceiling: readonly string[]) {
  return KEY_PRESETS.filter((p) => !('bound' in p) && p.scopes.every((s) => ceiling.includes(s)));
}

/** The scopes a sandbox key may hold, in the contract's order. */
export const SANDBOX_CEILING: readonly string[] = SANDBOX_KEY_SCOPES;

/** The preset a set of scopes equals, else null (Pick scopes). Order does not matter. */
export function presetOf(
  scopes: readonly string[],
  ceiling: readonly string[] = SANDBOX_CEILING,
): string | null {
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((s) => b.includes(s));
  const hit = presetsWithin(ceiling).find((p) => same(p.scopes, scopes));
  if (hit) return hit.label;
  return same(ceiling, scopes) ? FULL_SANDBOX.label : null;
}

/** The line a developer pastes: the key, as an environment variable. */
export const envLine = (secret: string): string => `PASSBOOK_KEY=${secret}`;
