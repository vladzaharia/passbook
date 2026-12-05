import type { Target } from './types.ts';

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
export interface ManagedGroup {
  /** The role name, or the group key. */
  key: string;
  kind: 'role' | 'custom' | 'adopted';
  /** Adopted groups only: org rules may feed it. Absent means not delegable. */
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
