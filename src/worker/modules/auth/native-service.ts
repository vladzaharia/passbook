import { z } from 'zod';
import {
  isNativeBinding,
  type NativePlatform,
  type NativeStartQuery,
} from '../../../shared/contracts/auth-native.ts';
import type { Amr } from '../../platform/auth.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { safeEqual, sha256Base64Url, sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { safeNext } from './next.ts';
import { signInOidc } from './oidc-sign-in.ts';
import * as repo from './repo-native.ts';
import {
  OIDC_PROVIDER,
  type OidcClaims,
  type SignInContext,
  type SignInResult,
} from './service.ts';
import { resolveSession } from './sessions.ts';

/** The whole flow, start to exchange. */
export const NATIVE_FLOW_TTL_MS = 10 * 60 * 1000;
/** A handoff code, from the callback to the exchange. */
export const NATIVE_CODE_TTL_MS = 60 * 1000;

const SEAL_KIND = 'native-sign-in';

/**
 * The sign-in a native flow ends in, by provider. The flow's `provider` and `amr` are checked
 * against this table at exchange, so a row that names anything else is refused.
 */
const SIGN_INS: Record<
  string,
  {
    amr: Amr;
    signIn: (ctx: ServiceContext, claims: OidcClaims, sign: SignInContext) => Promise<SignInResult>;
  }
> = {
  [OIDC_PROVIDER]: { amr: 'oidc', signIn: signInOidc },
};

/** A sealed claim set as the callback stored it; anything else is refused. */
const SealedClaimsSchema = z.object({
  sub: z.string().min(1),
  email: z.string().optional(),
  name: z.string().optional(),
  emailVerified: z.boolean(),
  groups: z.array(z.string()),
  authTime: z.number().optional(),
});
type SealedClaimSet = z.infer<typeof SealedClaimsSchema>;

/**
 * A same-origin path the app may land on: `safeNext`, and never an `/auth/*` page. The path is
 * decoded (until it stops changing, at most four times) before the check; anything that does
 * not decode, or has a backslash, an empty segment or a dot segment, is refused.
 */
export function safeNativeNext(raw: string | null | undefined): string | null {
  const next = safeNext(raw);
  if (!next) return null;
  let path = next.split(/[?#]/, 1)[0] ?? '';
  try {
    for (let i = 0; i < 5; i++) {
      const once = decodeURIComponent(path);
      if (once === path) break;
      path = once;
      if (i === 4) return null;
    }
  } catch {
    return null;
  }
  if (path.includes('\\') || path.includes('//')) return null;
  if (path.split('/').some((s) => s === '.' || s === '..')) return null;
  return /^\/auth(?:\/|$)/i.test(path) ? null : next;
}

/** The refusal behind every wrong, expired, used or mismatched code: one answer, the reason only in the log. */
const refused = (ctx: ServiceContext, reason: string) => {
  ctx.log.warn('auth.native_refused', { code: reason });
  return new ForbiddenError('This sign-in is no longer valid.', 'NATIVE_CODE_INVALID');
};

export async function startNativeFlow(
  ctx: ServiceContext,
  query: NativeStartQuery,
): Promise<{ id: string; next: string | null }> {
  const id = ctx.ids.id();
  const next = safeNativeNext(query.next);
  const provider = OIDC_PROVIDER;
  const now = ctx.clock.now();
  await repo.insertNativeFlow(ctx.env.DB, {
    id,
    challenge: query.challenge,
    state: query.state,
    bindHash: query.bind,
    platform: query.platform,
    next,
    stepUp: query.step_up === '1',
    provider,
    amr: SIGN_INS[provider]?.amr ?? 'oidc',
    now,
    expiresAt: now + NATIVE_FLOW_TTL_MS,
  });
  return { id, next };
}

/**
 * The callback's end for a native flow: seal the claims into the flow and mint the handoff code.
 * Null when the flow is gone, expired or already finished.
 */
export async function sealNativeFlow(
  ctx: ServiceContext,
  nativeId: string,
  claims: SealedClaimSet,
): Promise<{ code: string; state: string } | null> {
  const now = ctx.clock.now();
  const code = ctx.ids.token(32);
  const sealed = await encryptSecret(
    await loadKekRing(ctx.env),
    JSON.stringify(claims),
    credentialAad(nativeId, null, SEAL_KIND),
  );
  const done = await repo.sealNativeFlow(ctx.env.DB, {
    id: nativeId,
    codeHash: await sha256Hex(code),
    codeExpiresAt: now + NATIVE_CODE_TTL_MS,
    sealed,
    now,
  });
  return done ? { code, state: done.state } : null;
}

const bytes = (v: ArrayBuffer | number[]) => new Uint8Array(v);

/**
 * Trades a handoff code for a session. The code is consumed first and for good, so a wrong
 * verifier or binding burns it; every refusal is the same `NATIVE_CODE_INVALID`.
 */
export async function exchangeNativeCode(
  ctx: ServiceContext,
  input: {
    code: string;
    verifier: string;
    platform: NativePlatform;
    /** The `__Host-wallet_native` cookie of the WebView that asks. */
    binding: string | undefined;
  },
  sign: SignInContext,
): Promise<SignInResult & { next: string | null }> {
  const row = await repo.consumeNativeCode(ctx.env.DB, {
    codeHash: await sha256Hex(input.code),
    platform: input.platform,
    now: ctx.clock.now(),
  });
  if (!row) throw refused(ctx, 'NATIVE_CODE_UNKNOWN');
  if (!(await safeEqual(await sha256Base64Url(input.verifier), row.challenge)))
    throw refused(ctx, 'NATIVE_VERIFIER_MISMATCH');
  if (
    !isNativeBinding(input.binding) ||
    !(await safeEqual(await sha256Base64Url(input.binding), row.bind_hash))
  )
    throw refused(ctx, 'NATIVE_BINDING_MISMATCH');
  const provider = SIGN_INS[row.provider];
  if (!provider || provider.amr !== row.amr) throw refused(ctx, 'NATIVE_PROVIDER_UNKNOWN');

  let claims: SealedClaimSet;
  try {
    const plain = await decryptSecretText(
      await loadKekRing(ctx.env),
      {
        kekVersion: row.kek_version,
        iv: bytes(row.iv),
        wrappedDek: bytes(row.wrapped_dek),
        ciphertext: bytes(row.ciphertext),
      },
      credentialAad(row.id, null, SEAL_KIND),
    );
    claims = SealedClaimsSchema.parse(JSON.parse(plain));
  } catch (error) {
    ctx.log.error('auth.native_unseal_failed', { code: 'NATIVE_UNSEAL_FAILED', error });
    throw refused(ctx, 'NATIVE_UNSEAL_FAILED');
  }
  const next = safeNativeNext(row.next);
  const { authTime, ...rest } = claims;
  // A step-up must come back as the account the WebView holds; checked before anything is linked or revoked.
  const held =
    row.step_up && sign.previousCookie
      ? await resolveSession(ctx.env, ctx.clock, sign.previousCookie)
      : null;
  // An org sign-on session never steps up: refuse like any code that cannot be redeemed.
  if (held?.scopeOrg) throw refused(ctx, 'NATIVE_CODE_UNKNOWN');
  const result = await provider.signIn(ctx, rest, {
    ...sign,
    ...(held ? { stepUpUserId: held.userId } : {}),
    next,
    client: 'app',
    ...(authTime === undefined ? {} : { authTime }),
  });
  return { ...result, next };
}
