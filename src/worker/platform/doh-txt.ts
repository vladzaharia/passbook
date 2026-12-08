import { UnavailableError } from './errors.ts';

/** TXT lookup. An absent name or an empty answer resolves to `[]`; a resolver that cannot answer throws. */
export interface TxtResolver {
  txt(host: string, signal?: AbortSignal): Promise<string[]>;
}

/** DNS-over-HTTPS TXT resolver (Cloudflare). */
export function dohTxtResolver(fetchImpl: typeof fetch = fetch): TxtResolver {
  return {
    txt: async (host, signal) => {
      let body: { Status?: number; Answer?: { type: number; data: string }[] };
      try {
        const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=TXT`;
        const res = await fetchImpl(url, { headers: { accept: 'application/dns-json' }, signal });
        if (!res.ok) throw new Error(`DoH ${res.status}`);
        body = (await res.json()) as typeof body;
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new UnavailableError('Could not look up the host. Try again.', 'DNS_UNAVAILABLE');
      }
      // 0 NOERROR and 3 NXDOMAIN are answers; anything else (SERVFAIL, REFUSED) is the resolver failing.
      if (body.Status !== 0 && body.Status !== 3)
        throw new UnavailableError('Could not look up the host. Try again.', 'DNS_UNAVAILABLE');
      return (body.Answer ?? [])
        .filter((a) => a.type === 16)
        .map((a) => a.data.replace(/^"|"$/g, '').replace(/"\s+"/g, ''));
    },
  };
}
