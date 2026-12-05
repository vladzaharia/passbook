// The `IDP` service binding's RPC surface. Mirrors workers/polaris-binding/src/types.ts; types.test.ts fails on drift.
export const IDP_CODES = [
  'IDP_REFUSED',
  'IDP_BUDGET',
  'IDP_AUTH',
  'IDP_NOT_FOUND',
  'IDP_CONFLICT',
  'IDP_UPSTREAM',
  'IDP_UNSAFE_CONFIG',
  'IDP_DRIFT',
  'IDP_MISCONFIGURED',
  'IDP_FROZEN',
  'IDP_BREAKER',
  'IDP_NOT_MANAGED',
  'IDP_IN_USE',
  'IDP_CLIENT',
  'IDP_SCIM_FOREIGN',
] as const;
export type IdpCode = (typeof IDP_CODES)[number];

export const WRITABLE_ROLES = ['console', 'developer', 'support', 'personal'] as const;
/** The binding also writes staff and beta (#1030); PassBook manages them from R4b, so the runtime list leaves them out. */
export type ManagedRole = (typeof WRITABLE_ROLES)[number];
export type WritableRole = ManagedRole | 'staff' | 'beta';
export type Role = WritableRole | 'platform_admin' | 'users';

export type SignupKind = 'member' | 'developer' | 'member_developer' | 'platform';
/** A custom or adopted group, by key. Polaris ID ids and names never cross RPC. */
export type GroupKey = string;
export type GroupTarget = `g:${GroupKey}`;
/** What `apply` adds or removes: a writable role or a group. */
export type Target = WritableRole | GroupTarget;
export interface SignupSpec {
  kind: SignupKind;
  /** Custom or adopted group keys, at most 5. A `platform` signup needs at least one. */
  groups?: GroupKey[];
}

export type Actor = { kind: 'user' | 'key'; id: string } | { kind: 'system'; job: string };
/** Who and why. The actor is the caller's word: it is ledgered and picks budgets, nothing more. */
export interface WriteCtx {
  ref: string;
  reason: string;
  actor: Actor;
  dryRun?: boolean;
}
export type ApplyCtx = WriteCtx & { override?: boolean };

export interface IdpHealth {
  ok: boolean;
  unsafe: string[];
  warnings: string[];
  /** Custom or adopted targets (`g:<key>`) refused on their own: the group is renamed, gone or not allowed. */
  blocked: string[];
  groups: Record<string, string | null>;
  layout: string;
  transport: 'binding' | 'https';
  layoutSuspect: boolean;
  keyExpiresAt: number | null;
  checkedAt: number;
  mode: 'dry_run' | 'live';
  frozen: boolean;
  budget: Record<string, { day: number; limit: number }>;
  /** What stops a setup run as a whole (`binding_*`, `env_*`, `group_name_mismatch:*`): the binding's own gate. */
  setupBlock: string[];
  /** The four non-sensitive sign-up policy facts, a default-group count and whether a mail server is set; null when unread. */
  signup: SignupFacts | null;
  /** PassBook's sign-in app as the binding last read it; null when unread. */
  client: ClientFacts | null;
  features: { protectedMembers: boolean };
}

export type ProtectedMemberRole = 'platform_admin' | 'users';

export interface SignupFacts {
  allowUserSignups: 'disabled' | 'withToken' | 'open';
  emailVerification: 'disabled' | 'optional' | 'required';
  requireUserEmail: boolean;
  emailsVerified: boolean;
  defaultGroups: number;
  mail: boolean;
}
export interface ClientFacts {
  name: string;
  id: string;
  restricted: boolean;
  allowedRoles: string[];
  logo: boolean;
  callbacks: number;
}

export interface IdpDryRun {
  dryRun: true;
}
export interface IdpSignup {
  tokenId: string;
  /** A bearer link: never logged or stored. */
  url: string;
  expiresAt: number;
}
export interface ProvedSignup {
  tokenId: string;
  subject: string;
}
export interface ProofResult extends ProvedSignup {
  matches: ProvedSignup[];
  /** Only when `email` was passed: the proven account against the invited address. */
  emailMatch?: EmailMatch;
}
export type SkipReason = 'already' | 'absent' | 'not_ours';
export interface ApplyResult {
  added: Target[];
  removed: Target[];
  skipped: { role: Target; reason: SkipReason }[];
  dryRun: boolean;
}
export type AccountClass = 'created' | 'linked' | 'external';
export interface IdpLookup {
  roles: (Role | GroupTarget)[];
  disabled: boolean;
  isAdmin: boolean;
  class: AccountClass;
  grants: Target[];
  /** The subset of `grants` the binding read back (R1e). */
  confirmedGrants: { target: Target; confirmedAt: number }[];
}
export interface SnapshotMember {
  subject: string;
  disabled: boolean;
  isAdmin: boolean;
  grant: boolean;
}
export interface IdpSnapshot {
  roles: Record<string, { name: string; members: SnapshotMember[] }>;
  ended: { subject: string; role: Target }[];
}
export interface ManagedGroup {
  /** The role name, or the group key. */
  key: string;
  kind: 'role' | 'custom' | 'adopted';
  /** Adopted groups only: org rules may feed it. Absent (an older binding) means not delegable. */
  delegable?: boolean;
  name: string;
  friendlyName: string | null;
  members: number | null;
  claims: string[];
  /** Allowed OIDC clients other than PassBook's. */
  otherClients: number | null;
  /** Why this group blocks writes, such as `group_name_mismatch`. */
  flags: string[];
}
export type ClaimType = 'text' | 'number' | 'boolean' | 'json';
/** One managed claim value, typed. `null` in a change removes the key. */
export interface ClaimValue {
  type: ClaimType;
  value: unknown;
}
export type ClaimChange = ClaimValue | null;
export type ClaimOwner = { subject: string } | { group: Target };
export interface ClaimView {
  /** Managed keys only. */
  claims: Record<string, ClaimValue>;
  /** Keys other apps or the owner set, which the binding may not touch. Never listed. */
  otherKeys: number;
}
export type EmailMatch = 'match' | 'mismatch' | 'unverified';
export interface IdpCall {
  id: number;
  callId: string;
  phase: string;
  method: string;
  bucket: string | null;
  target: string | null;
  caller: string | null;
  actor: string | null;
  reason: string | null;
  role: string | null;
  delta: string | null;
  status: string | null;
  requestId: string | null;
  durationMs: number | null;
  at: number;
}

/** A setup write says whether it is a dry run: the binding refuses a call without the flag. */
export type SetupCtx = WriteCtx & { dryRun: boolean };

/** The two policy keys `ensureSignupSettings` may change, and nothing else. */
export type SignupPolicy = Pick<SignupFacts, 'allowUserSignups' | 'emailVerification'>;
/** `acceptUnverified` is the count of unverified accounts the caller saw: a write refuses when more exist now. */
export type SignupCtx = SetupCtx & { acceptUnverified?: number; accept?: 'unverified_users'[] };
export interface SignupResult {
  changed: boolean;
  from: SignupPolicy;
  to: SignupPolicy;
  unverifiedUsers: number;
  dryRun: boolean;
}

/** `rename` lets `placeRoleGroups` rename a legacy group in place to its configured new name; without it no group is renamed. */
export type PlaceCtx = SetupCtx & { rename?: boolean };

/** What `placeRoleGroups` did, or would do, per configured role. */
export type RolePlacement = 'already' | 'recorded' | 'created' | 'adopted' | 'missing' | 'in_use';
export interface PlaceResult {
  roles: Record<string, RolePlacement>;
  dryRun: boolean;
}
/** `adopt`: an existing group would be recorded (protected) or adopted (writable); `create`: a writable group would be made. */
export type RoleState = 'configured' | 'placed' | 'create' | 'adopt' | 'in_use' | 'missing';
/** `rename`: the old group takes the new name in place; `keep`: both exist and nothing is merged; `blocked`: `reason` says why. */
export type GroupAction = 'done' | 'create' | 'use' | 'rename' | 'keep' | 'missing' | 'blocked';
export interface GroupPlanRow {
  role: string;
  name: string;
  action: GroupAction;
  /** The old name, for `rename`, `keep` and a blocked rename. */
  from?: string;
  /** `rename_ldap`, `rename_shared:<n>`, `rename_recorded`, `rename_unadoptable`, `in_use`. */
  reason?: string;
}
export interface SetupStatus {
  client: {
    found: boolean;
    cimd: boolean;
    ours: boolean;
    /** Every callback URL is on PassBook's own origin. Setup writes refuse a client where this is false. */
    callbacksOurs: boolean;
    restricted: boolean;
    /** Placed roles whose group the client does not allow. */
    missingRoles: string[];
    /** Each alias group the main Worker's sign-in accepts: whether it exists and the client allows it. Never written. */
    aliases: { name: string; exists: boolean; allowed: boolean }[];
    /** Allowed groups that are not PassBook's. PassBook never removes them. */
    otherGroups: number;
    logo: boolean;
    darkLogo: boolean;
  };
  roles: Record<string, RoleState>;
  /** One row per role with the real group name and what setup does with it. Absent from an older binding. */
  groupPlan?: GroupPlanRow[];
  scim: {
    exists: boolean;
    endpointOk: boolean;
    /** Which of the caller's hashes (by index) is the SHA-256 of the live token; null when unknown. */
    token: 0 | 1 | 'other' | null;
    lastSyncedAt: number | null;
  };
}

export interface IdpRpc {
  health(): Promise<IdpHealth>;
  groups(): Promise<ManagedGroup[]>;
  createGroup(
    key: GroupKey,
    friendlyName: string,
    ctx: WriteCtx,
  ): Promise<{ key: GroupKey } | IdpDryRun>;
  ensureRoleGroup(role: WritableRole, ctx: WriteCtx): Promise<{ key: WritableRole } | IdpDryRun>;
  updateGroup(
    target: Target,
    change: { friendlyName: string },
    ctx: WriteCtx,
  ): Promise<{ target: Target } | IdpDryRun>;
  deleteGroup(key: GroupKey, ctx: WriteCtx): Promise<{ key: GroupKey } | IdpDryRun>;
  claims(owner: ClaimOwner): Promise<ClaimView>;
  setClaims(
    owner: ClaimOwner,
    changes: Record<string, ClaimChange>,
    ctx: WriteCtx,
  ): Promise<{ set: string[]; removed: string[]; dryRun: boolean }>;
  createSignup(spec: SignupSpec, ctx: WriteCtx): Promise<IdpSignup | IdpDryRun>;
  deleteSignup(tokenId: string, ctx: WriteCtx): Promise<'deleted' | 'used' | 'gone' | IdpDryRun>;
  proveSignup(
    tokenIds: string[],
    opts?: { subject?: string; email?: string },
  ): Promise<ProofResult | null>;
  findByVerifiedEmail(email: string, ctx: WriteCtx): Promise<{ subject: string } | null>;
  lookup(subject: string, opts?: { source?: 'scim' }): Promise<IdpLookup>;
  apply(
    subject: string,
    delta: { add?: Target[]; remove?: Target[] },
    ctx: ApplyCtx,
  ): Promise<ApplyResult>;
  setDisabled(
    subject: string,
    disabled: boolean,
    ctx: WriteCtx,
  ): Promise<{ result: 'disabled' | 'enabled' | 'already'; dryRun: boolean }>;
  setProtectedMember(
    subject: string,
    role: ProtectedMemberRole,
    member: boolean,
    ctx: WriteCtx,
  ): Promise<{ result: 'added' | 'removed' | 'already'; dryRun: boolean }>;
  /** `since` (epoch ms) widens `ended` to every grant ended for a missing member since then. */
  snapshot(ctx: WriteCtx & { since?: number }): Promise<IdpSnapshot>;
  freeze(reason: string, ctx: WriteCtx): Promise<'frozen' | 'already'>;
  /** Ledger rows from `since`, 1,000 at a time; pass the last row's id as `afterId` for the next page. */
  calls(since: number, afterId?: number): Promise<IdpCall[]>;
  // Setup: none takes a Polaris ID id, name, URL or endpoint; the only caller value is a fresh SCIM token.
  /** Reads the PassBook client, its SCIM connection and the unplaced role groups. Hashes are SHA-256 hex of candidate SCIM tokens. */
  setupStatus(opts?: { tokenHashes?: string[] }): Promise<SetupStatus>;
  placeRoleGroups(ctx: PlaceCtx): Promise<PlaceResult>;
  allowClientGroups(
    ctx: SetupCtx,
  ): Promise<{ result: 'already' | 'allowed'; added: number; dryRun: boolean }>;
  restrictClient(ctx: SetupCtx): Promise<{ result: 'already' | 'restricted'; dryRun: boolean }>;
  setClientLogo(ctx: SetupCtx): Promise<{ result: 'already' | 'set'; dryRun: boolean }>;
  /** `token` is the only caller value: a secret that addresses nothing. The endpoint is PassBook's own, from config. */
  ensureScim(
    token: string,
    ctx: SetupCtx,
  ): Promise<{ result: 'already' | 'created' | 'rotated'; dryRun: boolean }>;
  syncScim(ctx: SetupCtx): Promise<{ result: 'synced'; dryRun: boolean }>;
  /** Sets sign-ups to invitation only and email verification to required, nothing else. Reasons: `signup_needs_mail`, `signup_needs_email_policy`, `unverified_users:<n>`, `config_layout`, `config_ui_disabled`. */
  ensureSignupSettings(ctx: SignupCtx): Promise<SignupResult>;
}
