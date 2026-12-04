import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleWalletCredentials } from '../../../shared/contracts/wallet-providers.ts';
import { UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GOOGLE_WALLET_SCOPE } from './google-credentials.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { iamToken, keyRotatorState } from './sa-key-access.ts';

const WALLET_SA = 'wallet-service@example-project.iam.gserviceaccount.com';
const ROTATOR_SA = 'rotator@example-project.iam.gserviceaccount.com';
let pem: string;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const der = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer,
  );
  const base64 = btoa(Array.from(der, (byte) => String.fromCharCode(byte)).join(''));
  // The label is spliced in so secret scanners do not read a generated test key as a committed one.
  const label = ['PRIVATE', 'KEY'].join(' ');
  pem = `-----BEGIN ${label}-----\n${base64}\n-----END ${label}-----`;
});

const credentials = () =>
  ({
    issuerId: '33880000000223344',
    serviceAccountEmail: WALLET_SA,
    privateKeyPem: pem,
    scopes: [GOOGLE_WALLET_SCOPE],
  }) as unknown as GoogleWalletCredentials;

const fetcher = vi.fn();
beforeEach(() => {
  fetcher.mockReset();
  fetcher.mockImplementation(async () =>
    Response.json({ access_token: 'ya29.x', token_type: 'Bearer', expires_in: 3600 }),
  );
  setManagedDeps({ fetcher: () => fetcher as unknown as typeof fetch });
});

afterEach(() => setManagedDeps());

function ctxOf(secret?: string) {
  const error = vi.fn();
  const ctx = {
    env: secret === undefined ? {} : { GOOGLE_KEY_ROTATOR_CREDENTIALS: secret },
    clock: { now: () => 1_700_000_000_000 },
    log: { error },
  } as unknown as ServiceContext;
  return { ctx, error };
}

/** The `iss` claim of the JWT assertion sent to the token endpoint. */
function signedAs(): string {
  const body = String(fetcher.mock.calls[0]?.[1]?.body);
  const jwt = new URLSearchParams(body).get('assertion') ?? '';
  return JSON.parse(atob((jwt.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))).iss;
}

describe('key rotator credential', () => {
  it('signs as the rotator when the secret is set', async () => {
    const secret = JSON.stringify({ serviceAccountEmail: ROTATOR_SA, privateKeyPem: pem });
    expect(await iamToken(ctxOf(secret).ctx, credentials())).toBe('ya29.x');
    expect(signedAs()).toBe(ROTATOR_SA);
  });

  it('falls back to the Wallet service account when unset', async () => {
    await iamToken(ctxOf().ctx, credentials());
    expect(signedAs()).toBe(WALLET_SA);
  });

  it('refuses a malformed secret with a stable code and sends nothing', async () => {
    const { ctx, error } = ctxOf('{not json');
    await expect(iamToken(ctx, credentials())).rejects.toBeInstanceOf(UnavailableError);
    expect(error).toHaveBeenCalledWith('wallet.key_rotator_invalid', {
      code: 'WALLET_KEY_ROTATOR_INVALID',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an email outside gserviceaccount.com',
      { serviceAccountEmail: 'a@example.com', privateKeyPem: 'PEM' },
    ],
    ['a key that is not a PEM', { serviceAccountEmail: ROTATOR_SA, privateKeyPem: 'pem' }],
  ])('refuses %s', async (_name, secret) => {
    const body = {
      ...secret,
      privateKeyPem: secret.privateKeyPem === 'PEM' ? pem : secret.privateKeyPem,
    };
    const { ctx } = ctxOf(JSON.stringify(body));
    await expect(iamToken(ctx, credentials())).rejects.toBeInstanceOf(UnavailableError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keyRotatorState tells unset, valid and malformed apart', () => {
    const ok = JSON.stringify({ serviceAccountEmail: ROTATOR_SA, privateKeyPem: pem });
    expect(keyRotatorState({ GOOGLE_KEY_ROTATOR_CREDENTIALS: ok })).toBe('valid');
    expect(keyRotatorState({ GOOGLE_KEY_ROTATOR_CREDENTIALS: `  ${ok}\n` })).toBe('valid');
    expect(keyRotatorState({ GOOGLE_KEY_ROTATOR_CREDENTIALS: '{}' })).toBe('malformed');
    expect(keyRotatorState({ GOOGLE_KEY_ROTATOR_CREDENTIALS: '  ' })).toBe('unset');
    expect(keyRotatorState({})).toBe('unset');
  });

  it('rejects a long whitespace run in the key without backtracking', () => {
    const bad = JSON.stringify({
      serviceAccountEmail: ROTATOR_SA,
      privateKeyPem: `-----BEGIN PRIVATE KEY-----${' '.repeat(30_000)}x`,
    });
    expect(keyRotatorState({ GOOGLE_KEY_ROTATOR_CREDENTIALS: bad })).toBe('malformed');
  });
});
