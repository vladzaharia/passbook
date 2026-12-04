import type {
  IdpRpc,
  IdpSignup,
  Role,
  SignupKind,
  Target,
} from '../../src/worker/modules/idp/types.ts';
import type { FakeAccount, FakeGroup } from './fake-idp-groups.ts';
import type { FakeSetup } from './fake-idp-setup.ts';

export interface FakeIdp extends IdpRpc {
  /** The `IDP` binding for a test env. */
  binding: IdpRpc;
  /** Signup tokens minted and not deleted, by id. */
  signups: Map<
    string,
    IdpSignup & { kind: SignupKind; targets: Target[]; ref: string; used: boolean }
  >;
  /** Role groups (seeded: console, developer), custom and adopted groups, by role or key. */
  groupStore: Map<string, FakeGroup>;
  accounts: Map<string, FakeAccount>;
  /**
   * Whether the PassBook client lets the account sign in: it is group-restricted, so the account must hold a PassBook
   * role group (design-1 section 2.3). A custom group does not count.
   */
  canSignIn(subject: string): boolean;
  /** PassBook's client and SCIM connection: seed it, then read what the setup methods changed. */
  setup: FakeSetup;
  /** Method names called, in order. */
  log: string[];
  /** Writes the binding would have sent to Polaris ID. Dry runs and refusals add none. */
  writes: number;
  frozen: boolean;
  /** The reason the last freeze call carried (the binding takes a code, never free text). */
  freezeReason: string | null;
  mode: 'dry_run' | 'live';
  /** Makes the next call to `method` (or any call with `*`) fail as the binding does: `CODE: text`. */
  failNext(code: string, method?: string): void;
  /** Another write holds `s:<subject>`, `role:<role>` or `g:<key>`; writes that need it answer `IDP_CONFLICT`. */
  holdLease(key: string): void;
  /** The other write finished: the lease is free again. */
  releaseLease(key: string): void;
  /** The owner changed a group in Polaris ID: `state: 'gone'`, `renamed: true` or a half-finished `deleting`. */
  setGroupState(key: string, state: Pick<FakeGroup, 'state' | 'renamed'>): void;
  /** The person finished signup with this token: `proveSignup` now finds them. */
  completeSignup(
    tokenId: string,
    subject: string,
    account?: { email?: string; emailVerified?: boolean },
  ): void;
  /** Seeds an account that already exists in Polaris ID. */
  addAccount(
    subject: string,
    init?: Partial<Omit<FakeAccount, 'roles' | 'grants'>> & { roles?: (Role | `g:${string}`)[] },
  ): void;
}

export interface FakeIdpOptions {
  now?: () => number;
  mode?: 'dry_run' | 'live';
  /** The key owner's subject: never writable. */
  keyUser?: string;
  /** Starts allowed per bucket (`apply_add`, `group_write`, `preview`, ...) before `IDP_BUDGET`. */
  budget?: Partial<Record<string, number>>;
  /** Live removals allowed in this fake's lifetime before `IDP_BREAKER` (the binding allows 25 a run). */
  breaker?: number;
  /** Groups outside the namespace the owner lets PassBook manage (`ADOPT_GROUPS`): key to name. */
  adopt?: Record<string, string>;
  /** `CLAIM_KEYS`: exact claim keys outside `passbook_*`. */
  claimKeys?: string[];
  /** The developer group's live name `health()` reports; sign-in reads `OIDC_DEVELOPER_GROUP`. */
  developerGroup?: string | null;
  /** `features.protectedMembers` health reports (default true; 'absent' leaves `features` out, as an older binding does). */
  members?: boolean | 'absent';
  /** `CUSTOM_GROUP_LIMIT`. */
  customLimit?: number;
  /** Signup token ids start with this (a suite whose database outlives one fake needs them unique). */
  tokenPrefix?: string;
}
