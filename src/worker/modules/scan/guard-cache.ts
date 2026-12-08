import type { ScannerAuth } from '../../platform/auth.ts';
import type { GuardReads } from './repo-guard.ts';

/**
 * The per-isolate guard cache (scan-speed plan 2.2). Keyed by the SHA-256 of the bearer token, never
 * the token itself, and never logged. A hit skips the guard's one read batch; it cannot authorize
 * anything the grant would refuse, because every write re-checks the epochs in SQL, in its own batch.
 * What is cached: the scanner, its scope, session and events as the batch read them, with the epochs
 * each was read at. What never is: the staff binding and staff row (read per request), `retriesCommitted`,
 * rate limits, replay and idempotency, anything per pass, hours open or closed (computed from the cached
 * hours and the clock), `staff_confirmed_at`.
 */
export const GUARD_CACHE_TTL_MS = 30_000;
export const GUARD_CACHE_MAX = 500;

export interface GuardCacheEntry {
  reads: GuardReads;
  /** Hard expiry, from the injected clock. */
  expiresAt: number;
  /**
   * The device's effective `staffSignIn` when the actor was built; unknown until then. Only a hint for
   * whether a hit reads the staff row: the actor's own value is derived live on every request, so a staff
   * change shows at once (`staff-sign-in-follows-staff.test.ts`).
   */
  staffSignIn?: boolean;
}

const entries = new Map<string, GuardCacheEntry>();

/** Tests only: each test starts with a cold isolate. */
export function resetGuardCache(): void {
  entries.clear();
}

export const guardCacheSize = (): number => entries.size;

export function cacheGet(hash: string, now: number): GuardCacheEntry | undefined {
  const entry = entries.get(hash);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    entries.delete(hash);
    return undefined;
  }
  // Most recently used last: the Map's first key is the least.
  entries.delete(hash);
  entries.set(hash, entry);
  return entry;
}

export function cachePut(hash: string, reads: GuardReads, now: number): GuardCacheEntry {
  const entry: GuardCacheEntry = { reads, expiresAt: now + GUARD_CACHE_TTL_MS };
  entries.delete(hash);
  entries.set(hash, entry);
  for (const key of entries.keys()) {
    if (entries.size <= GUARD_CACHE_MAX) break;
    entries.delete(key);
  }
  return entry;
}

export const cacheEvict = (hash: string): void => void entries.delete(hash);

/** How each request's credential was served; numbers and words only reach the timing log. */
interface Served {
  hash: string;
  hit: boolean;
  entry: GuardCacheEntry;
}
const served = new WeakMap<ScannerAuth, Served>();
export const markServed = (auth: ScannerAuth, s: Served): void => void served.set(auth, s);
export const servedOf = (auth: ScannerAuth): Served | undefined => served.get(auth);

/**
 * Display-label allowlist: fields a hit may serve up to one TTL stale because no authority or act
 * decision reads them. Everything else in the cache value must be in an epoch bump set
 * (`platform/authority-columns.ts`; `scanning_devices` columns bump the scanner's `config_epoch`
 * through the 0297 trigger). `guard-cache-audit.test.ts` fails when a cached field is in neither.
 */
export const DISPLAY_LABELS: Record<string, readonly string[]> = {
  scanners: [
    'name',
    'updated_at',
    // Stamps the touch writes on a miss; a hit decides nothing from them.
    'last_seen_at',
    'contact_at',
    'contact_prev_at',
    'online_since',
  ],
  // `require_practice` is read fresh at each sign-in (practice-require.ts), never decided from a hit.
  scanning_sessions: ['name', 'hours_next_at', 'setup_template_id', 'require_practice'],
  scanning_devices: [
    'capabilities',
    'reported_at',
    'created_at',
    'updated_at',
    // A kiosk's reported reader status (joined from scan_kiosk_status): shown, never a decision.
    'kiosk_reader',
    // Set once at the link device's insert; ending the link revokes the scanner (0544), which bumps its credential epoch.
    'staff_user_id',
  ],
  scan_events: ['name', 'note', 'updated_at', 'expected', 'expected_at', 'setup_key'],
  orgs: ['name'],
  users: ['name'],
  // Usability of a template is a per-pass fact: the act's pass fence checks it (G2a, W4), not this entry.
  templates: ['status', 'org_id', 'id'],
  scan_event_templates: ['event_id', 'template_id'],
  scanner_templates: ['template_id'],
};

/**
 * `scanning_devices` columns that move the scanner's `config_epoch` (trigger 0297; `input_mode` joins
 * them with G2a's migration 0444, W2; `nfc_reader` and `reader_epoch` with NR8's 0535).
 */
export const DEVICE_BUMP_COLUMNS: readonly string[] = [
  'scanner_id',
  'session_id',
  'org_id',
  'mode',
  'surface',
  'effective_surface',
  'overrides',
  'input_mode',
  'nfc_reader',
  'reader_epoch',
  'device_key',
  'admin_user_id',
];

/** Columns the device row takes from `scanners` and `users`, by join: audited under their own table. */
export const DEVICE_JOINED: Record<string, string> = {
  name: 'scanners',
  kind: 'scanners',
  device_role: 'scanners',
  token_hash: 'scanners',
  last_seen_at: 'scanners',
  revoked_at: 'scanners',
  settings: 'scanners',
  updated_at: 'scanners',
  ownership: 'scanners',
  personal_staff_id: 'scanners',
  sign_in_ceiling: 'scanners',
  alerts: 'scanners',
  coverage: 'scanners',
  admin_name: 'users',
};

/**
 * Columns a hit re-reads on every request (`guard-cache-hit.ts`), so the entry's copy is never used:
 * the staff binding on `scanners`, the whole `scan_staff` row, and what a decision or a key reads:
 * the token hash and CSRF secret (a rotated credential), `has_screens` (draft permission, live
 * publishing), the session's epoch, status, `updated_at` (the roster key) and archive state, and the
 * events' epochs and archive state. A divergence in any of them evicts the entry and runs the guard as
 * a miss. Never put these on `DISPLAY_LABELS`.
 */
export const REVALIDATED_COLUMNS: Record<string, readonly string[] | '*'> = {
  scanning_sessions: ['config_epoch', 'status', 'updated_at', 'archived_at', 'deleted_at'],
  scan_events: ['config_epoch', 'archived_at'],
  scanners: [
    'token_hash',
    'csrf_secret',
    'has_screens',
    'staff_id',
    'staff_since',
    'staff_auth_epoch',
    'staff_seen_at',
    'staff_confirmed_at',
    'staff_until',
    'staff_via',
    'staff_factor',
    'staff_pin_kind',
    'staff_badge_id',
    'staff_badge_credential_generation',
    'staff_badge_lifecycle_generation',
    'staff_level',
    'staff_step_level',
    'staff_step_seen_at',
    'paused_at',
  ],
  scan_staff: '*',
};
