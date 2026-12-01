import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdFreshKey, takeFreshKey } from './fresh-key.ts';
import { dropToken, forgetTokens, keyRefusal, keysChanged, workbenchToken } from './token.ts';

afterEach(() => {
  forgetTokens();
  vi.unstubAllGlobals();
});

const refuse = () =>
  vi.fn(async () =>
    Response.json(
      {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'SANDBOX_KEY_MISSING',
        detail: 'Roll or make a key.',
      },
      { status: 409, headers: { 'content-type': 'application/problem+json' } },
    ),
  );

describe('a refused mint', () => {
  it('is asked once, not on every call, until the token is dropped', async () => {
    const fetchMock = refuse();
    vi.stubGlobal('fetch', fetchMock);
    for (let i = 0; i < 5; i++)
      await expect(workbenchToken('sbx', 'csrf')).rejects.toMatchObject({
        status: 409,
        code: 'SANDBOX_KEY_MISSING',
      });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    dropToken('sbx');
    await expect(workbenchToken('sbx', 'csrf')).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is forgotten when a key changes', async () => {
    const fetchMock = refuse();
    vi.stubGlobal('fetch', fetchMock);
    await expect(workbenchToken('sbx', 'csrf')).rejects.toMatchObject({ status: 409 });
    expect(keyRefusal('sbx')).toMatchObject({ code: 'SANDBOX_KEY_MISSING' });
    keysChanged('sbx');
    expect(keyRefusal('sbx')).toBeNull();
    await expect(workbenchToken('sbx', 'csrf')).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('forgetting the tokens (sign-out) drops a held fresh key', () => {
    holdFreshKey('sbx', 'pbp_test_x');
    forgetTokens();
    expect(takeFreshKey('sbx')).toBeNull();
  });
});

describe('a mint that overlaps a key change', () => {
  it('the old mint does not clear the new one: two calls, one request each', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const ok = () =>
      Response.json({
        token: 't',
        orgId: 'org',
        mode: 'test',
        subject: 'member',
        expiresAt: Date.now() + 900_000,
      });
    const fetchMock = vi.fn(async () => {
      await gate;
      return ok();
    });
    vi.stubGlobal('fetch', fetchMock);
    const first = workbenchToken('org', 'csrf');
    keysChanged('org');
    const second = workbenchToken('org', 'csrf');
    const third = workbenchToken('org', 'csrf');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    release?.();
    await Promise.all([first, second, third]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
