import { SameOriginAuthPath, type SignInResponse } from '../../../shared/contracts/sign-in.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { envString } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { ipPrefix } from './cookies.ts';
import { findAccount } from './repo-discover.ts';
import { bumpCounter } from './repo-magic.ts';
import { SIGN_IN_PROVIDERS } from './sign-in-providers/index.ts';
import type { SignInProviderMatch } from './sign-in-providers/types.ts';

export const DISCOVER_ADDRESS_HOURLY_CAP = 10;
const HOUR = 60 * 60 * 1000;

/** `SIGN_IN_DISCOVER_CAP` raises the cap for e2e runs, whose sign-ins repeat one address past ten an hour; unset or invalid keeps 10. */
export function discoverCap(env: object): number {
  const n = Number(envString(env, 'SIGN_IN_DISCOVER_CAP'));
  return Number.isInteger(n) && n >= DISCOVER_ADDRESS_HOURLY_CAP ? n : DISCOVER_ADDRESS_HOURLY_CAP;
}

/**
 * Over the cap the caller falls back to email, never a status that singles the address out. Keyed by
 * address and network, so solves from elsewhere cannot push a chosen address off its redirect.
 */
export async function withinDiscoverCap(
  ctx: ServiceContext,
  email: string,
  ip: string,
): Promise<boolean> {
  const scope = `${email}|${ipPrefix(ip) ?? 'unknown'}`;
  const key = `sign-in:discover:${await keyedDigest(ctx.env, 'counter.sign-in-discover.v2', scope)}`;
  const now = ctx.clock.now();
  return (await bumpCounter(ctx.env.DB, key, now - (now % HOUR))) <= discoverCap(ctx.env);
}

const ref = (m: SignInProviderMatch) => ({ id: m.id, label: m.label });

/** Email to provider decision (design §1). Reads only; the redirect branch writes nothing. */
export async function discoverSignIn(
  ctx: ServiceContext,
  email: string,
  next: string | null,
): Promise<SignInResponse> {
  const account = await findAccount(ctx.env.DB, email);
  const matches = SIGN_IN_PROVIDERS.flatMap((p) => p.match(ctx, account)).filter((m) => {
    if (SameOriginAuthPath.safeParse(m.startPath(next)).success) return true;
    ctx.log.error('auth.sign_in.provider_path_rejected', {
      code: 'SIGN_IN_PROVIDER_PATH',
      provider: m.id,
    });
    return false;
  });
  const [only] = matches;
  if (!only) return { method: 'email' };
  const url = (m: SignInProviderMatch) => m.startPath(next);
  if (matches.length === 1 && (only.coversPasses || !account.holder))
    return { method: 'redirect', provider: ref(only), url: url(only) };
  return {
    method: 'choose',
    providers: matches.map((m) => ({ ...ref(m), url: url(m) })),
    email: !matches.some((m) => m.coversPasses),
  };
}
