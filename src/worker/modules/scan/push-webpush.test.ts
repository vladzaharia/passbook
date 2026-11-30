import { describe, expect, it } from 'vitest';
import { fromBase64Url, toBase64Url } from '../../platform/ids.ts';
import { encryptPayload, vapidJwt } from './push-webpush.ts';

// RFC 8291 section 5 and appendix A.
const AS_PUBLIC =
  'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const UA_PUBLIC =
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
// The 86-octet header and the ciphertext are separate base64url strings; join the bytes, not the text.
const HEADER =
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const CIPHERTEXT = '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ';
const BODY = toBase64Url(new Uint8Array([...fromBase64Url(HEADER), ...fromBase64Url(CIPHERTEXT)]));

const ecJwk = (pub: string, d: string) => {
  const p = fromBase64Url(pub);
  return {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(p.slice(1, 33)),
    y: toBase64Url(p.slice(33, 65)),
    d,
  };
};

describe('aes128gcm payload', () => {
  it('matches the RFC 8291 example byte for byte', async () => {
    const asPrivate = await crypto.subtle.importKey(
      'jwk',
      ecJwk(AS_PUBLIC, AS_PRIVATE),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    );
    const out = await encryptPayload(
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      { p256dh: UA_PUBLIC, auth: AUTH },
      { salt: fromBase64Url(SALT), asPrivate, asPublic: fromBase64Url(AS_PUBLIC) },
    );
    expect(toBase64Url(out)).toBe(BODY);
  });

  it('round-trips through a random key pair', async () => {
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair;
    const uaPub = new Uint8Array(
      (await crypto.subtle.exportKey('raw', ua.publicKey)) as ArrayBuffer,
    );
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const out = await encryptPayload(new TextEncoder().encode('{"id":"x"}'), {
      p256dh: toBase64Url(uaPub),
      auth: toBase64Url(auth),
    });
    expect(out.length).toBe(86 + 10 + 1 + 16);
    const asPub = out.slice(21, 86);
    const salt = out.slice(0, 16);
    const asKey = await crypto.subtle.importKey(
      'raw',
      asPub,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    );
    const secret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'ECDH', public: asKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
        ua.privateKey,
        256,
      ),
    );
    const hk = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) =>
      new Uint8Array(
        await crypto.subtle.deriveBits(
          { name: 'HKDF', hash: 'SHA-256', salt: s, info },
          await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']),
          n * 8,
        ),
      );
    const e = new TextEncoder();
    const info = new Uint8Array([...e.encode('WebPush: info\0'), ...uaPub, ...asPub]);
    const ikm = await hk(auth, secret, info, 32);
    const cek = await hk(salt, ikm, e.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hk(salt, ikm, e.encode('Content-Encoding: nonce\0'), 12);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce },
        await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']),
        out.slice(86),
      ),
    );
    expect(new TextDecoder().decode(plain)).toBe('{"id":"x"}\u0002');
  });
});

describe('VAPID JWT', () => {
  it('carries aud, exp and sub, and verifies under the public key', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const pub = new Uint8Array(
      (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer,
    );
    const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
    const jwt = await vapidJwt(
      'https://push.example.test/send/abc?x=1',
      'https://wallet.test',
      toBase64Url(pub),
      jwk.d as string,
      1_000,
    );
    const [h, c, s] = jwt.split('.') as [string, string, string];
    const dec = (v: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(v)));
    expect(dec(h)).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(dec(c)).toEqual({
      aud: 'https://push.example.test',
      exp: 1_000 + 43_200,
      sub: 'https://wallet.test',
    });
    expect(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        pair.publicKey,
        fromBase64Url(s),
        new TextEncoder().encode(`${h}.${c}`),
      ),
    ).toBe(true);
  });
});
