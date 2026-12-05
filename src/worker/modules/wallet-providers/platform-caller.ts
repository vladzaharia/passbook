import type { Actor } from '../../platform/actor.ts';
import type { SessionAuth } from '../../platform/auth.ts';

/** A platform route's caller: the gate's `Actor` (a platform admin or a Platform key), or an admin session. */
export type WalletPlatformCaller = Actor | SessionAuth;

export const isActor = (by: WalletPlatformCaller): by is Actor => 'principal' in by;

/** A Platform key: it reads and acts on nothing of a personal organization. */
export const isKey = (by: WalletPlatformCaller): boolean => isActor(by) && by.keyId !== null;
