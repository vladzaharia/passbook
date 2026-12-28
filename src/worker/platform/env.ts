import type { Job } from '../jobs/types.ts';

/** Worker environment. `Env` comes from `wrangler types`; this adds bindings that are optional at runtime. */
export interface AppEnv
  extends Omit<
    Env,
    | 'APNS'
    | 'BREAKGLASS_TOKEN_SHA256'
    | 'JOBS'
    | 'JOBS_DLQ'
    | 'WEBHOOK_JOBS'
    | 'OIDC_CLIENT_SECRET'
    | 'RECORD_ISSUER'
  > {
  /** Test-only rollout switches. Set each surface to exactly "1" to allow it. Unset and Live are closed. */
  PROFILE_PRIVATE_ENABLED?: string;
  PROFILE_PROMPTS_ENABLED?: string;
  PROFILE_VIEWS_ENABLED?: string;
  PROFILE_DELIVERY_ENABLED?: string;
  /** Optional comma-separated pilot IDs. An empty or malformed list authorizes no scope. */
  PROFILE_TEST_USER_IDS?: string;
  PROFILE_TEST_ORG_IDS?: string;
  PROFILE_TEST_SESSION_IDS?: string;
  /** Optional private custody service for server-authorized Basic Test images only. */
  RECORD_ISSUER?:
    | Env['RECORD_ISSUER']
    | import('../../shared/contracts/record-custody.ts').RecordSigner;
  /** Private Test issuer service. Provisioned only in the isolated verifier environment. */
  CARRIER_VERIFIER?: {
    claim?(input: {
      holderId: string;
      sessionHash: string;
      passId: string;
      handoffDigest: string;
      proof: import('../../shared/contracts/shared-sun-presentation.ts').SharedPresentation;
    }): Promise<import('../../shared/contracts/carriers.ts').AssignedCarrier>;
    reserve(input: {
      orgId: string;
      scannerId: string;
      sessionId: string;
      actorDigest: string;
      input:
        | import('../../shared/contracts/shared-sun-presentation.ts').SharedPresentation
        | { idempotencyKey: string };
    }): Promise<import('../../shared/contracts/scan-credentials.ts').PresentationReceipt>;
  };
  /** The generated type is Queue<unknown>; producers are checked against `Job`. */
  JOBS: Queue<Job>;
  JOBS_DLQ: Queue<Job>;
  /** Outbound webhook lanes only (`wallet-webhooks`), served by the same consumer. */
  WEBHOOK_JOBS: Queue<Job>;
  /**
   * Absent until the platform certificate is uploaded; treated as "push unavailable".
   * Omit keeps a generated required `APNS` (mtls_certificates uncommented) from clashing.
   */
  APNS?: Fetcher;
  /** Only for a registered Pocket ID client; a CIMD client id (oidc-cimd.ts) has no secret. */
  OIDC_CLIENT_SECRET?: string;
  /** Analytics Engine SQL API token (secret). Absent: the API-calls soft meter is not rolled up. */
  CF_ANALYTICS_TOKEN?: string;
  /** Account the Analytics Engine SQL API is called for; needed with `CF_ANALYTICS_TOKEN`. */
  CF_ACCOUNT_ID?: string;
  /** Pass assistant provider key (secret). Absent: the assistant is unavailable. */
  ANTHROPIC_API_KEY?: string;
  /**
   * Optional secret: JSON `{"serviceAccountEmail","privateKeyPem"}` of a rotator service account that holds keyAdmin
   * on the Wallet service account. Unset: key create and delete use the Wallet service account's own key.
   */
  GOOGLE_KEY_ROTATOR_CREDENTIALS?: string;
  /** SHA-256 of the break-glass token. Unset turns the route off. */
  BREAKGLASS_TOKEN_SHA256?: string;
  /** Web Push (VAPID) key pair, base64url: the 65-byte public point and the 32-byte private scalar. Either unset turns scan push off. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** Bearer token Polaris ID presents to the SCIM receiver (`/scim/v2`). Unset turns the receiver off. */
  SCIM_BEARER_TOKEN?: string;
  /** Rate tier for API keys with none stored: standard, high or bulk. Unset or unknown means standard. */
  API_RATE_TIER_DEFAULT?: string;
  /** Optional ceiling on the daily magic-link volume. */
  MAGIC_LINK_DAILY_CAP?: string;
  /** Optional chain override; defaults to the bundled WWDR G4. */
  SIGNER_PLATFORM_INTERMEDIATE?: string;
  /** KEK version the MAC keys derive from; unset means root 1 (`EVIDENCE_ROOT`). See docs/operations.md, MAC key rotation. */
  MAC_KEY_VERSION?: string;
  /** Lowest key version whose print codes still verify; unset means no floor. Reprint moves a print to the current version. */
  PRINT_CODE_MIN_VERSION?: string;
  /** Set only while `tokens.remac` rewrites MACs after MAC_KEY_VERSION changed: the version they were under. */
  MAC_KEY_VERSION_PREVIOUS?: string;
  /** Not a required secret: once a newer KEK holds every envelope, KEK_V1 is retired (docs/operations.md, KEK rotation). */
  KEK_V1?: string;
  KEK_V2?: string;
  KEK_V3?: string;
  /**
   * HKDF-Extract of the KEK of that version (tools/keys.ts mac-root): derives every MAC key and opens no
   * envelope, but it forges every token and evidence MAC the KEK would, so keep it as secret as the KEK and
   * escrow it the same way.
   */
  MAC_ROOT_V1?: string;
  MAC_ROOT_V2?: string;
}

/** Binding names come from the generated Env, so renaming a ratelimits entry fails typecheck. */
export type RateLimitName = { [K in keyof Env]: Env[K] extends RateLimit ? K : never }[keyof Env];

export const RATE_LIMITS = [
  'RL_LOGIN',
  'RL_MAGIC_LINK',
  'RL_PUBLIC',
  'RL_PUBLIC_ASSET',
  'RL_HOLDER_CODE',
  'RL_APPLE',
  'RL_APPLE_IP',
  'RL_API_KEY',
  'RL_API_KEY_HIGH',
  'RL_API_KEY_BULK',
  'RL_API_KEY_T60',
  'RL_API_KEY_T120',
  'RL_API_KEY_T6000',
  'RL_API_ORG',
  'RL_API_ORG_T120',
  'RL_API_ORG_T240',
  'RL_API_ORG_T1200',
  'RL_API_ORG_T12000',
  'RL_API_TRY',
  'RL_API_TRY_ASSET',
  'RL_WEBHOOK',
  'RL_REFRESH',
  'RL_SCAN_PAIR',
  'RL_SCAN',
  'RL_SCAN_LOOKUP',
  'RL_SCAN_ORG',
  'RL_SCAN_DRAFT',
  'RL_SCAN_BATCH',
  'RL_SCAN_IMAGE',
  'RL_PRACTICE_KIT',
  'RL_GOOGLE_CALLBACK',
  'RL_WEBHOOK_HOST',
  'RL_WEBHOOK_HOST_ORG',
  'RL_WEBHOOK_OUT',
  'RL_JOIN',
  'RL_TEMPLATE_UPLOAD',
  'RL_SESSION',
  'RL_ACCESS',
  'RL_ACCESS_ALL',
  'RL_PLATFORM_WRITE',
  'RL_SIMULATE',
  'RL_WEBHOOK_LEDGER',
  'RL_SANDBOX_DELIVERY',
  'RL_CLI_START',
  'RL_CLI_POLL',
  'RL_AI_RUN',
  'RL_PRINT_CLAIM',
  'RL_IDP_OPS',
  'RL_SCREEN_ART_UPLOAD',
] as const satisfies readonly RateLimitName[];

/**
 * Fails to compile when a ratelimits binding is missing from RATE_LIMITS.
 * @public
 */
export const RATE_LIMITS_COVER_ALL: [Exclude<RateLimitName, (typeof RATE_LIMITS)[number]>] extends [
  never,
]
  ? true
  : never = true;

/** Reads a string secret or var that is not part of the generated `Env` (e.g. SIGNER_<PREFIX>_*). */
export function envString(env: object, name: string): string | undefined {
  const value = (env as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function baseUrl(env: Pick<AppEnv, 'PUBLIC_BASE_URL'>): string {
  return env.PUBLIC_BASE_URL.replace(/\/+$/, '');
}
