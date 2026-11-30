import { describe, expect, it } from 'vitest';
import {
  PassBook,
  PassBookError,
  verifyWebhook,
  WebhookSignatureError,
} from '../../sdk/typescript/src/index.ts';

const make = (baseUrl: string) => new PassBook({ apiKey: 'pbp_test_x', baseUrl });

describe('the base URL', () => {
  it('accepts https and plain http only for this machine', () => {
    for (const ok of [
      'https://passbook.mobile',
      'https://x.test/',
      'http://localhost:8787',
      'http://127.0.0.1:8787',
    ])
      expect(() => make(ok), ok).not.toThrow();
  });

  it('refuses http to any other host, other schemes and garbage', () => {
    for (const bad of [
      'http://passbook.mobile',
      'http://localhost.evil.test',
      'http://127.0.0.1.evil.test',
      'ftp://x.test',
      'nope',
    ])
      expect(() => make(bad), bad).toThrow(PassBookError);
  });
});

describe('redirects', () => {
  it('are never followed, and the key is sent once', async () => {
    const seen: Array<{ url: string; redirect: string | undefined }> = [];
    const pb = new PassBook({
      apiKey: 'pbp_test_x',
      baseUrl: 'https://passbook.test',
      maxRetries: 0,
      fetch: async (input, init) => {
        seen.push({ url: String(input), redirect: init?.redirect });
        return new Response(null, { status: 302, headers: { location: 'https://evil.test/' } });
      },
    });
    await expect(pb.passes.retrieve('p1')).rejects.toBeInstanceOf(PassBookError);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.redirect).toBe('manual');
  });
});

describe('verifyWebhook secrets', () => {
  it('rejects an empty secret, alone or in a list, with no_secret', async () => {
    const headers = {
      'x-passbook-timestamp': '1700000000',
      'x-passbook-signature': `v1=${'0'.repeat(64)}`,
    };
    for (const secret of ['', [''], ['', ''], []] as const) {
      const error = await verifyWebhook('{}', headers, secret, { now: 1700000000 }).catch(
        (e: unknown) => e,
      );
      expect(error, JSON.stringify(secret)).toBeInstanceOf(WebhookSignatureError);
      expect((error as WebhookSignatureError).reason).toBe('no_secret');
    }
  });
});
