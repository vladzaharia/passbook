// Rolling badge codes (badge-login design D9, D10, D12, D14). Pure: no I/O, time is a parameter.
export type RollingChannel = 'G' | 'S' | 'A' | 'W';

export const ROLLING_PREFIX = 'PBR1';
export const ROLLING_CHANNELS: readonly RollingChannel[] = ['G', 'S', 'A', 'W'];
export const ROLLING_DIGITS = 8;
export const ROLLING_SKEW_MS = 90_000;
export const APPLE_MIN_PERIOD_S = 1800;
export const APPLE_ACCEPTED_PERIODS = 3;

const MESSAGE_LEN = 39;
const TEXT = new TextEncoder();
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PARSE_RE = /^PBR1([GSAW])([A-Z2-7]{26})([0-9]{8})$/;

export interface ParsedRollingCode {
  channel: RollingChannel;
  handle: string;
  value: string;
}

export interface RollingOptions {
  samsungNative?: boolean;
}

export function formatRollingCode(channel: RollingChannel, handle: string, value: string): string {
  return `${ROLLING_PREFIX}${channel}${handle}${value}`;
}

export function parseRollingCode(text: unknown): ParsedRollingCode | null {
  if (typeof text !== 'string' || text.length !== MESSAGE_LEN) return null;
  const m = PARSE_RE.exec(text);
  if (!m) return null;
  return { channel: m[1] as RollingChannel, handle: m[2] as string, value: m[3] as string };
}

async function hmac(
  hash: 'SHA-1' | 'SHA-256',
  key: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource));
}

// Sub-key K(label) = HMAC-SHA256(master, label). The caller passes the master for the key version.
async function subKey(master: Uint8Array, label: string): Promise<Uint8Array> {
  return hmac('SHA-256', master, TEXT.encode(label));
}

function base32(bytes: Uint8Array): string {
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31];
  return out;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function deriveHandle(
  master: Uint8Array,
  passId: string,
  seed: string,
): Promise<string> {
  const k = await subKey(master, 'rolling-handle.v1');
  return base32((await hmac('SHA-256', k, TEXT.encode(`${passId}|${seed}`))).slice(0, 16));
}

// 20-byte TOTP key; the channel is inside the derivation, so channels never share values.
export async function deriveTotpKey(
  master: Uint8Array,
  passId: string,
  seed: string,
  channel: RollingChannel,
): Promise<Uint8Array> {
  const k = await subKey(master, 'rolling-totp.v1');
  return (await hmac('SHA-256', k, TEXT.encode(`${passId}|${seed}|${channel}`))).slice(0, 20);
}

export async function handleRef(master: Uint8Array, handle: string): Promise<string> {
  const k = await subKey(master, 'rolling-ref.v1');
  return `h1:${hex(await hmac('SHA-256', k, TEXT.encode(handle)))}`;
}

export function stepFor(timeMs: number, periodS: number): number {
  return Math.floor(timeMs / (periodS * 1000));
}

export function stepStartMs(step: number, periodS: number): number {
  return step * periodS * 1000;
}

// RFC 6238 over HMAC-SHA1 (RFC 4226 dynamic truncation).
export async function totp(
  key: Uint8Array,
  step: number,
  digits = ROLLING_DIGITS,
): Promise<string> {
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(step));
  const h = await hmac('SHA-1', key, msg);
  const o = (h[19] as number) & 15;
  const bin = new DataView(h.buffer, h.byteOffset + o, 4).getUint32(0) & 0x7fffffff;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export function periodFor(
  channel: RollingChannel,
  intervalSeconds: number,
  opts: RollingOptions = {},
): number {
  const floored = channel === 'A' || (channel === 'S' && !opts.samsungNative);
  return floored ? Math.max(intervalSeconds, APPLE_MIN_PERIOD_S) : intervalSeconds;
}

export function acceptedSteps(
  channel: RollingChannel,
  intervalSeconds: number,
  nowMs: number,
  opts: RollingOptions = {},
): number[] {
  const period = periodFor(channel, intervalSeconds, opts);
  const cur = stepFor(nowMs, period);
  if (channel === 'A' || (channel === 'S' && !opts.samsungNative)) {
    return Array.from({ length: APPLE_ACCEPTED_PERIODS }, (_, i) => cur - i);
  }
  const lo = nowMs - intervalSeconds * 1000 - ROLLING_SKEW_MS;
  const hi = nowMs + ROLLING_SKEW_MS;
  const out: number[] = [];
  for (let s = stepFor(lo, period); s <= stepFor(hi, period) + 1; s++) {
    const t = stepStartMs(s, period);
    if (t >= lo && t <= hi) out.push(s);
  }
  return out;
}

function diffChars(a: string, b: string): number {
  if (a.length !== b.length) return 1;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d;
}

// Checks every candidate step without an early exit; returns the latest matching step or null.
export async function verifyRollingValue(
  key: Uint8Array,
  channel: RollingChannel,
  intervalSeconds: number,
  nowMs: number,
  value: string,
  opts: RollingOptions = {},
): Promise<number | null> {
  let matched: number | null = null;
  for (const step of acceptedSteps(channel, intervalSeconds, nowMs, opts)) {
    const diff = diffChars(await totp(key, step), value);
    if (diff === 0 && (matched === null || step > matched)) matched = step;
  }
  return matched;
}

// D12: an access read needs no new step; a credential use needs a step above the mark.
export function markAllows(
  use: 'access' | 'credential',
  step: number,
  mark: number | null,
): boolean {
  return use === 'access' || mark === null || step > mark;
}

export function nextMark(step: number, mark: number | null): number {
  return mark === null ? step : Math.max(step, mark);
}

// Field names per https://developers.google.com/wallet/reference/rest/v1/RotatingBarcode (key is Base16).
export function googleRotatingBarcode(handle: string, key: Uint8Array, periodSeconds: number) {
  return {
    type: 'QR_CODE',
    valuePattern: `${ROLLING_PREFIX}G${handle}{totp_value_0}`,
    totpDetails: {
      periodMillis: String(periodSeconds * 1000),
      algorithm: 'TOTP_SHA1',
      parameters: [{ key: hex(key), valueLength: ROLLING_DIGITS }],
    },
  };
}

// D14: offline roster entry, first 32 hex characters of sha256('r:' + handle).
export async function rosterHash(handle: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', TEXT.encode(`r:${handle}`));
  return hex(new Uint8Array(d)).slice(0, 32);
}
