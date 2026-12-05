import { CAPABILITY_SHAPES } from './capability-patterns.ts';

/** Anchored where a loose match would hide an operational field (`unknownKey`, `cooldownKey`, `ownKey` counts, `pinSetAt`). */
export const SENSITIVE_KEY =
  /(authorization|cookie|token|secret|password|passphrase|private|credential|signature|csrf|api[-_]?key|session|bearer|email|personalization|userinfo|pushtoken|push_token|auth_token|download|scan[-_]?code|setup[-_]?code(?:[-_]?hash)?$|barcode|rolling[-_]?key|(?:^|[^a-zA-Z])(?:seed|handle)(?:[-_]?ref)?$|pair(?:ing)?[-_]?code$|(?:device|user)[-_]?code$|[a-zA-Z]hmac[-_]?key$|[a-zA-Z]private[-_]?key$|[a-zA-Z]secret$|(?:^|[^a-zA-Z])(?:file|meta|aes|hmac)[-_]?keys?(?![a-z])|[a-z](?:File|Meta|Aes|Hmac)Keys?$|^keys$|key[-_]?material|key[-_]?hex|totp[-_]?details|value[-_]?pattern)|^pairing$/i;

/** Staff and unlock PINs (`pin`, `newPIN`, `staffPins`, `pinHash`, `STAFF_PIN`) and camelCase rolling seeds and handles (`rollingSeed`, `rollingHandleRef`). Kept apart so `pinSetAt`, `pinOnly`, `pinMacVersion`, `staffPinId`, `shipping`, `mapping` and `reseedAt` stay readable. */
export const PIN_KEY =
  /(?:^|[^a-zA-Z])[pP]in(?:[-_]?[hH]ash|[-_]?[cC]ode|s)?$|[a-z]Pin(?:Hash|Code|s)?$|(?:^|_)PINS?(?:_HASH)?$|[a-z]PINS?$|[a-z](?:Seed|Handle)(?:Ref)?$/;

/** Group sizes a typed or printed code is spaced in; the separators are the ones `codeKeyOf` strips. */
const SEPARATED_GROUPS = [2, 3, 4, 5, 6, 8, 13] as const;
function separatedCode(group: number): RegExp {
  const full = Math.floor(26 / group);
  const rest = 26 - full * group;
  const tail = rest ? `[\\s-][A-Z2-7]{${rest}}` : '';
  return new RegExp(
    `\\b[A-Z2-7]{${group}}(?:[\\s-][A-Z2-7]{${group}}){${full - 1}}${tail}\\b`,
    'gi',
  );
}

/** Capability URLs and tokens (`CAPABILITY_SHAPES`), ApplePass/Bearer headers, webhook secrets, JWTs, PEM blocks and emails. Shared with the developer request log. */
export const VALUE_PATTERNS: [RegExp, string][] = [
  ...CAPABILITY_SHAPES,
  [/(ApplePass|Bearer)\s+[A-Za-z0-9._~+/=-]+/g, '$1 [redacted]'],
  [/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted jwt]'],
  [/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, '[redacted pem]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted email]'],
  [/PBR1[GSAW][A-Z2-7]{26}[0-9]{8}/g, '[redacted code]'],
  [/\b[A-Z2-7]{26}\b/gi, '[redacted code]'],
  ...SEPARATED_GROUPS.map((g): [RegExp, string] => [separatedCode(g), '[redacted code]']),
];

const MAX_DEPTH = 6;
const MAX_STRING = 2000;

export function redactString(value: string): string {
  let out = value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...` : value;
  for (const [pattern, replacement] of VALUE_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

const STACK_FRAMES = 8;
const CAUSE_DEPTH = 2;

export interface RedactOptions {
  /** Include the first frames of an Error's stack (error level only). */
  stack?: boolean;
}

function serializeError(
  error: Error,
  options: RedactOptions,
  causeDepth: number,
): Record<string, unknown> {
  const code = (error as { code?: unknown }).code;
  const out: Record<string, unknown> = { name: error.name, message: redactString(error.message) };
  if (typeof code === 'string' || typeof code === 'number') out.code = code;
  if (error.cause !== undefined && causeDepth < CAUSE_DEPTH) {
    out.cause =
      error.cause instanceof Error
        ? serializeError(error.cause, { ...options, stack: false }, causeDepth + 1)
        : redact(error.cause, 0, options);
  }
  if (options.stack && error.stack) {
    out.stack = redactString(
      error.stack
        .split('\n')
        .slice(0, STACK_FRAMES + 1)
        .join('\n'),
    );
  }
  return out;
}

export function redact(value: unknown, depth = 0, options: RedactOptions = {}): unknown {
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (value instanceof Error) return serializeError(value, options, 0);
  if (Array.isArray(value))
    return value.slice(0, 50).map((item) => redact(item, depth + 1, options));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] =
      SENSITIVE_KEY.test(key) || PIN_KEY.test(key)
        ? '[redacted]'
        : redact(item, depth + 1, options);
  }
  return out;
}
