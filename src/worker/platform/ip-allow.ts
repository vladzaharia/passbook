import { ipv6Groups } from './ip.ts';

interface Net {
  v: 4 | 6;
  /** The address (or network) as an integer. */
  n: bigint;
  bits: number;
}

function addressOf(ip: string): { v: 4 | 6; n: bigint } | null {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const text = mapped?.[1] ?? ip;
  if (text.includes(':')) {
    const groups = ipv6Groups(text);
    return groups ? { v: 6, n: BigInt(`0x${groups.join('')}`) } : null;
  }
  const octets = text.split('.');
  if (octets.length !== 4 || !octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255))
    return null;
  return { v: 4, n: octets.reduce((acc, o) => (acc << 8n) | BigInt(o), 0n) };
}

/** `203.0.113.0/24`, `2001:db8::/32` or a single address; null when malformed. Host bits must be zero. */
export function parseCidr(text: string): Net | null {
  const [addr, len, extra] = text.trim().split('/');
  if (!addr || extra !== undefined) return null;
  const a = addressOf(addr);
  if (!a) return null;
  const width = a.v === 4 ? 32 : 128;
  if (len !== undefined && !/^\d{1,3}$/.test(len)) return null;
  const bits = len === undefined ? width : Number(len);
  if (bits > width) return null;
  const hostMask = (1n << BigInt(width - bits)) - 1n;
  return (a.n & hostMask) === 0n ? { v: a.v, n: a.n, bits } : null;
}

/** Whether `ip` falls in any entry. An address that cannot be read matches nothing. */
export function ipAllowed(ip: string | undefined, cidrs: readonly string[]): boolean {
  const a = ip ? addressOf(ip) : null;
  if (!a) return false;
  const width = a.v === 4 ? 32 : 128;
  return cidrs.some((c) => {
    const net = parseCidr(c);
    return net?.v === a.v && a.n >> BigInt(width - net.bits) === net.n >> BigInt(width - net.bits);
  });
}

/** The widest range an allowlist may hold, in bits: wider than an IPv4 /8 or an IPv6 /32 is no allowlist. */
const MIN_BITS = { 4: 8, 6: 32 } as const;

/**
 * Whether a list is too broad to restrict anything: a range wider than the minimum, or ranges that
 * together cover a whole address family. Entries that do not parse are not judged here.
 */
export function ipListTooBroad(cidrs: readonly string[]): boolean {
  const nets = cidrs.map(parseCidr).filter((n): n is Net => n !== null);
  if (nets.some((n) => n.bits < MIN_BITS[n.v])) return true;
  for (const v of [4, 6] as const) {
    const width = v === 4 ? 32 : 128;
    const spans = nets
      .filter((n) => n.v === v)
      .map((n) => [n.n, n.n | ((1n << BigInt(width - n.bits)) - 1n)] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    let next = 0n;
    for (const [from, to] of spans) {
      if (from > next) break;
      if (to + 1n > next) next = to + 1n;
    }
    if (next >= 1n << BigInt(width)) return true;
  }
  return false;
}

/** Cloudflare's published ranges, which a Worker's outbound requests also leave from: one such address stands for every tenant. */
const SHARED_EGRESS = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]
  .map(parseCidr)
  .filter((n): n is Net => n !== null);

/** Whether any entry overlaps a range that shared Workers egress uses. Entries that do not parse are not judged here. */
export function ipListHasSharedEgress(cidrs: readonly string[]): boolean {
  return cidrs.some((c) => {
    const net = parseCidr(c);
    if (!net) return false;
    return SHARED_EGRESS.some((e) => {
      if (e.v !== net.v) return false;
      const width = BigInt(net.v === 4 ? 32 : 128);
      const bits = BigInt(Math.min(e.bits, net.bits));
      return net.n >> (width - bits) === e.n >> (width - bits);
    });
  });
}
