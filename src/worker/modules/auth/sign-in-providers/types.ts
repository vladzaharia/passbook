import type { ServiceContext } from '../../../platform/service-context.ts';

/** What one query learns about an address. Unknown addresses yield the same shape, all empty. */
export interface DiscoveredAccount {
  email: string;
  userId: string | null;
  status: 'active' | 'disabled' | null;
  /** The `pocketid` identity's groups, null when the account has none. */
  pocketidGroups: string[] | null;
  /** The user holds a live `platform_admin` grant: the admin group maps to a role only with one. */
  platformAdmin: boolean;
  /** The address is a live pass holder's. */
  holder: boolean;
}

export interface SignInProviderMatch {
  /** 'pocketid', later `org:${orgId}`. */
  id: string;
  label: string;
  /** Always a same-origin '/auth/...' path. */
  startPath(next: string | null): string;
  /** Does a session from this provider reach My passes? */
  coversPasses: boolean;
}

export interface SignInProvider {
  id: string;
  /** Does this provider own the account? Reads nothing beyond `account`; no writes. */
  match(ctx: ServiceContext, account: DiscoveredAccount): SignInProviderMatch[];
  /** The match for a session this provider issued. */
  forSession(): SignInProviderMatch;
}
