import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppBindings } from './context.ts';
import { handleError } from './error-handler.ts';
import { NotFoundError } from './errors.ts';
import { createLogger, redact, redactString } from './log.ts';

describe('redaction', () => {
  it('redacts sensitive keys at any depth', () => {
    const out = redact({
      ok: 'yes',
      code: 'NOT_FOUND',
      headers: { authorization: 'Bearer abc', cookie: 'x' },
      body: { email: 'a@b.co', personalization: { n: 1 }, nested: { sessionId: 's' } },
    }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/Bearer abc|a@b\.co|"n":1/);
    expect(out.code).toBe('NOT_FOUND');
    expect(out.ok).toBe('yes');
  });

  it('redacts PIN and NFC key fields at any depth, and leaves look-alikes', () => {
    const out = JSON.stringify(
      redact({
        pin: '123456',
        staff_pin: '234567',
        pins: ['p1n5'],
        staffPins: { a: 'p1n6' },
        rollingSeed: 's33d',
        rollingHandleRef: 'h4ndl',
        rollingHandle: 'h4nd2',
        newSeed: 's33e',
        rolling: { keyHex: 'k3yh', totpDetails: { k: 't0tp' }, valuePattern: 'v4lp' },
        reseedAt: 5,
        body: { approval: { newPin: '345678', newPIN: 'p1n7' }, list: [{ pinHash: 'h4sh' }] },
        nfc: { fileKey: 'ff00', metaKey: 'aa11', keys: ['k1'] },
        shipping: 'ok',
        mapping: 'ok',
        keysetId: 'ks-1',
        unknownKey: 'u1',
        cooldownKey: 'c1',
        ownKey: 3,
        pinSetAt: 111,
        pinOnly: true,
        pinMacVersion: 2,
        staffPinId: 'sp-1',
      }),
    );
    for (const secret of [
      '123456',
      '234567',
      'p1n5',
      'p1n6',
      '345678',
      'p1n7',
      'h4sh',
      'ff00',
      'aa11',
      'k1',
      's33d',
      'h4ndl',
      'h4nd2',
      's33e',
      'k3yh',
      't0tp',
      'v4lp',
    ])
      expect(out).not.toContain(secret);
    for (const kept of [
      '"shipping":"ok"',
      '"reseedAt":5',
      '"mapping":"ok"',
      'ks-1',
      '"unknownKey":"u1"',
      '"cooldownKey":"c1"',
      '"ownKey":3',
      '"pinSetAt":111',
      '"pinOnly":true',
      '"pinMacVersion":2',
      'sp-1',
    ])
      expect(out).toContain(kept);
  });

  it('redacts setup codes by key at any depth', () => {
    const out = JSON.stringify(
      redact({
        setupCode: 'S1',
        setup_code: 'S2',
        nested: { 'setup-code': 'S3' },
        setupIssuedAt: 5,
      }),
    );
    expect(out).not.toMatch(/S[123]/);
    expect(out).toContain('"setupIssuedAt":5');
    expect(JSON.stringify(redact({ setupCodeExpiresAt: 99, setupCodeHash: 'h' }))).toBe(
      '{"setupCodeExpiresAt":99,"setupCodeHash":"[redacted]"}',
    );
    expect(
      redactString('see /account/badges/setup#setupCode=ABCD-1234 and ?setup_code=X1&a=2'),
    ).toBe('see /account/badges/setup#setupCode=[redacted] and ?setup_code=[redacted]&a=2');
  });

  it('redacts secret-named query values and URL credentials', () => {
    const out = redactString(
      'https://u:hunter2@h.test/x?id_token=A1&api_key=B2&client-secret=C3&password=D4&X-Amz-Signature=E5&ok=1',
    );
    expect(out).not.toMatch(/hunter2|A1|B2|C3|D4|E5/);
    expect(out).toContain('ok=1');
  });

  it('redacts username-only userinfo, signed-URL parameters and encoded separators', () => {
    const out = redactString(
      'https://ghp_abc@github.com/x?X-Goog-Signature=S1&X-Goog-Credential=S2&jwt=S3&session=S4&pwd=S5 u%3Faccess_token%3DS6',
    );
    expect(out).not.toMatch(/ghp_abc|S1|S2|S3|S4|S5|S6/);
    expect(redactString('https://h.test?x=1:2@3')).toBe('https://h.test?x=1:2@3');
  });

  it('redacts encoded setup code links', () => {
    for (const url of [
      'x%23setupCode%3DABCD1234',
      'x%3FsetupCode=ABCD1234',
      'x?a=1%26setup_code%3DABCD1234',
    ]) {
      expect(redactString(url)).not.toContain('ABCD');
    }
  });

  it('redacts pairing codes by key and by link, and keeps a bare code', () => {
    const out = JSON.stringify(
      redact({
        code: 'NOT_FOUND',
        pairCode: 'ABCD-1234',
        pair_code: 'ABCD-5678',
        pairing: { code: 'WXYZ-9999', url: 'https://x.test/scan#pair=WXYZ-9999' },
        pairingState: 'open',
      }),
    );
    expect(out).not.toMatch(/ABCD|WXYZ/);
    expect(out).toContain('"code":"NOT_FOUND"');
    expect(out).toContain('"pairingState":"open"');
    expect(redactString('open https://x.test/scan#pair=ABC123 now')).toBe(
      'open https://x.test/scan#pair=[redacted] now',
    );
  });

  it('redacts camelCase secret keys and pairingCode, and keeps ops fields', () => {
    const out = JSON.stringify(
      redact({
        objectIdHmacKey: 'h1',
        signingPrivateKey: 'p1',
        clientSecret: 's1',
        pairingCode: 'PC-1',
        hmacKeyVersion: 2,
        newFileKey: 'nf1',
        pairingCodes: 3,
        keysetId: 'ks',
      }),
    );
    for (const secret of ['h1', 'p1', 's1', 'PC-1', 'nf1']) expect(out).not.toContain(secret);
    expect(out).toContain('"hmacKeyVersion":2');
    expect(out).toContain('"pairingCodes":3');
    expect(out).toContain('"keysetId":"ks"');
  });

  it('redacts the wallet image route /w/i/<ref>', () => {
    expect(redactString('GET /w/i/abcdefghijklmnop.png')).toBe('GET /w/i/[redacted]');
  });

  it('redacts webhook secrets, JWTs, NFC links and /w/ links in strings', () => {
    expect(redactString('whsec_abc123DEF')).toBe('whsec_[redacted]');
    expect(redactString('t eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl')).toBe('t [redacted jwt]');
    expect(redactString('https://x/t/slug?p=abc&m=def')).toBe(
      'https://x/t/slug?p=[redacted]&m=[redacted]',
    );
    expect(redactString('GET /w/abcdefghijklmnop')).toBe('GET /w/[redacted]');
  });

  it('redacts scanner tokens in strings and nested values', () => {
    const token = `wls_abcd1234_${'A'.repeat(43)}`;
    expect(redactString(`Cookie: __Host-wallet_scan=${token}`)).toBe(
      'Cookie: __Host-wallet_scan=wls_[redacted]',
    );
    const out = JSON.stringify(redact({ note: token, deep: { list: [`got ${token}`] } }));
    expect(out).not.toContain('abcd1234');
    expect(out).toContain('wls_[redacted]');
  });

  it('redacts capability URLs, keys, emails and PEM blocks in strings', () => {
    expect(redactString('GET /p/abcdefghijklmnopqrstuv/pass.pkpass')).toBe(
      'GET /p/[redacted]/pass.pkpass',
    );
    expect(redactString('https://x/auth/magic?t=secret123&x=1')).toBe(
      'https://x/auth/magic?t=[redacted]&x=1',
    );
    expect(
      redactString('GET /j/abcdefghijklmnopqrstuv and /preview/abc123.4.5.abcdef0123456789'),
    ).toBe('GET /j/[redacted] and /preview/[redacted]');
    expect(redactString('https://x/export?sig=abc&exp=123')).toBe(
      'https://x/export?sig=[redacted]&exp=[redacted]',
    );
    expect(redactString('key wlt_abc_def')).toBe('key wlt_[redacted]');
    for (const label of ['pb', 'pbp', 'pbo'])
      expect(redactString(`key ${label}_live_abc12345_${'x'.repeat(43)}`)).toBe(
        `key ${label}_[redacted]`,
      );
    expect(redactString('sub_total and pbx_1')).toBe('sub_total and pbx_1');
    // Embedded in a field name or a URL-encoded value, where no word boundary stands before the label.
    const tail = `${'x'.repeat(8)}_${'y'.repeat(43)}`;
    expect(redactString(`token_pb_live_${tail}`)).not.toContain('yyyy');
    expect(redactString(`k%3Dpb_test_${tail}`)).not.toContain('yyyy');
    expect(redactString(`k%3Dwlt_${tail}`)).not.toContain('yyyy');
    expect(redactString('mail me@example.com')).toBe('mail [redacted email]');
    expect(redactString('-----BEGIN PRIVATE KEY-----\nAAA\n-----END PRIVATE KEY-----')).toBe(
      '[redacted pem]',
    );
  });

  it('writes one JSON line with the base context', () => {
    const lines: string[] = [];
    const log = createLogger(
      { requestId: 'r1' },
      { sink: (l) => lines.push(l), now: () => 5 },
    ).child({ orgId: 'o1' });
    log.info('pass.created', { code: 'OK', token: 'secret' });
    log.debug('skipped');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      level: 'info',
      event: 'pass.created',
      at: 5,
      requestId: 'r1',
      orgId: 'o1',
      code: 'OK',
      token: '[redacted]',
    });
  });

  it('handles errors and deep objects without throwing', () => {
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 20; i++) {
      const next: Record<string, unknown> = {};
      cursor.next = next;
      cursor = next;
    }
    expect(() => redact({ error: new Error('boom'), deep })).not.toThrow();
  });
});

describe('error logging', () => {
  const capture = () => {
    const lines: Record<string, unknown>[] = [];
    const log = createLogger({}, { sink: (line) => lines.push(JSON.parse(line)), now: () => 1 });
    return { lines, log };
  };

  it('keeps the code of an AppError and a redacted stack at error level', () => {
    const { lines, log } = capture();
    const error = new NotFoundError('Gone for jo@example.com.', 'PASS_NOT_FOUND');
    log.error('x.failed', { error });
    const entry = lines[0] as {
      code: string;
      error: { code: string; message: string; stack: string };
    };
    expect(entry.code).toBe('PASS_NOT_FOUND');
    expect(entry.error.code).toBe('PASS_NOT_FOUND');
    expect(entry.error.message).not.toContain('jo@example.com');
    expect(entry.error.stack).toContain('NotFoundError');
    expect(entry.error.stack.split('\n').length).toBeLessThanOrEqual(9);
  });

  it('serializes the cause two levels deep and omits stacks below error level', () => {
    const { lines, log } = capture();
    const deep = new Error('l3', { cause: new Error('l4') });
    log.warn('x.warn', {
      code: 'X',
      error: new Error('l1', { cause: new Error('l2', { cause: deep }) }),
    });
    const error = (lines[0] as { error: Record<string, unknown> }).error;
    expect(error.stack).toBeUndefined();
    const l2 = error.cause as Record<string, unknown>;
    const l3 = l2.cause as Record<string, unknown>;
    expect(l2.message).toBe('l2');
    expect(l3).toBeDefined();
    expect(l3.cause).toBeUndefined();
  });
});

describe('request.failed', () => {
  it('logs method, route template and stack, never the raw path', async () => {
    const lines: Record<string, unknown>[] = [];
    const app = new Hono<AppBindings>();
    app.use('*', async (c, next) => {
      c.set('requestId', 'r1');
      c.set(
        'log',
        createLogger({}, { sink: (line) => lines.push(JSON.parse(line)), now: () => 1 }),
      );
      await next();
    });
    app.get('/p/:token', () => {
      throw new Error('boom');
    });
    app.onError(handleError);
    const response = await app.request('/p/secret-token-value-0123456789');
    expect(response.status).toBe(500);
    const entry = lines.find((l) => l.event === 'request.failed') as Record<string, unknown>;
    expect(entry.route).toBe('/p/:token');
    expect(entry.method).toBe('GET');
    expect((entry.error as { stack: string }).stack).toContain('boom');
    expect(JSON.stringify(entry)).not.toContain('secret-token-value');
  });
});

describe('scan codes and barcodes', () => {
  it('are redacted by key', () => {
    const lines: Record<string, unknown>[] = [];
    const log = createLogger({}, { sink: (line) => lines.push(JSON.parse(line)), now: () => 1 });
    log.info('pass.scan', {
      scanCode: 'S3CRET',
      scan_code: 'S3CRET',
      practiceCode: 'S3CRET',
      practice_code: 'S3CRET',
      barcodeValue: 'B4RCODE',
      ok: 1,
    });
    const entry = JSON.stringify(lines[0]);
    expect(entry).not.toContain('S3CRET');
    expect(entry).not.toContain('B4RCODE');
    expect(lines[0]?.ok).toBe(1);
  });
});
