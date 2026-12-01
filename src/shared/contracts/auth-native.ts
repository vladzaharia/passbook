import { z } from 'zod';

/** Native staff app sign-in: the system browser signs in, the WebView trades a one-time code for a session. */

export const NATIVE_PLATFORMS = ['ios', 'android'] as const;
export type NativePlatform = (typeof NATIVE_PLATFORMS)[number];

/** The binding cookie the app sets in its WebView jar before it starts a flow. */
export const NATIVE_COOKIE = '__Host-wallet_native';

/** Appended to the WebView's user agent by both shells: `PassBookStaff/<version> (ios|android)`. */
export const NATIVE_UA_PATTERN = /\bPassBookStaff\/[\w.+-]{1,32} \((ios|android)\)/;

const b64url = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/);

/** 32 random bytes, or the SHA-256 of them, as unpadded base64url. */
const B64_256 = b64url(43, 43);

/** The shape of a binding cookie the app sets: anything else was not issued by a shell. */
export const isNativeBinding = (v: string | undefined): v is string => B64_256.safeParse(v).success;

export const NativeStartQuerySchema = z.object({
  /** b64url(SHA-256(verifier)). */
  challenge: B64_256,
  state: b64url(22, 64),
  platform: z.enum(NATIVE_PLATFORMS),
  /** b64url(SHA-256(B)) of the `__Host-wallet_native` cookie value B. */
  bind: B64_256,
  next: z.string().max(512).optional(),
  /** Recorded only: every native flow is a fresh sign-in. */
  step_up: z.literal('1').optional(),
  prompt: z.literal('login').optional(),
});
export type NativeStartQuery = z.infer<typeof NativeStartQuerySchema>;

export const NativeReturnQuerySchema = z.object({ code: B64_256, state: b64url(22, 64) });
export type NativeReturnQuery = z.infer<typeof NativeReturnQuerySchema>;

export const NativeExchangeFormSchema = z.object({ code: B64_256, verifier: B64_256 });
export type NativeExchangeForm = z.infer<typeof NativeExchangeFormSchema>;
