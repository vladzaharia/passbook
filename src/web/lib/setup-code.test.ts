import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loginHref } from './redirect.ts';
import {
  captureSetupFragment,
  SETUP_FRAGMENT_KEY,
  SETUP_ROUTE_PATH,
  takeSetupCode,
} from './setup-code.ts';

function fakeWindow(url: string) {
  const u = new URL(url, 'https://passbook.test');
  const replaceState = vi.fn();
  const win = {
    location: { pathname: u.pathname, search: u.search, hash: u.hash },
    history: { state: null, replaceState },
  } as unknown as Pick<Window, 'location' | 'history'>;
  return { win, replaceState };
}

afterEach(() => {
  takeSetupCode();
  vi.restoreAllMocks();
});

describe('setup code capture', () => {
  it('keeps only the code from the real fragment form and removes the fragment', () => {
    const { win, replaceState } = fakeWindow(
      `${SETUP_ROUTE_PATH}?badge=b1#${SETUP_FRAGMENT_KEY}=ABCD-1234`,
    );
    captureSetupFragment(win);
    expect(replaceState).toHaveBeenCalledWith(null, '', `${SETUP_ROUTE_PATH}?badge=b1`);
    expect(takeSetupCode()).toBe('ABCD-1234');
    expect(takeSetupCode()).toBeNull();
  });

  it('accepts the code without its separator', () => {
    captureSetupFragment(fakeWindow(`${SETUP_ROUTE_PATH}#setupCode=ABCD1234`).win);
    expect(takeSetupCode()).toBe('ABCD1234');
  });

  it('strips but does not keep a malformed or oversized value', () => {
    for (const hash of [
      '#ABCD-1234',
      `#setupCode=${'A'.repeat(500)}`,
      '#setupCode=AB',
      '#setupCode=ABCD-12<>',
    ]) {
      const { win, replaceState } = fakeWindow(`${SETUP_ROUTE_PATH}${hash}`);
      captureSetupFragment(win);
      expect(replaceState).toHaveBeenCalledWith(null, '', SETUP_ROUTE_PATH);
      expect(takeSetupCode()).toBeNull();
    }
  });

  it.each([`${SETUP_ROUTE_PATH}/`, '/Account/Badges/Setup', `${SETUP_ROUTE_PATH}//`])(
    'treats %s as the setup route',
    (path) => {
      const { win, replaceState } = fakeWindow(`${path}#setupCode=ABCD-1234`);
      captureSetupFragment(win);
      expect(replaceState).toHaveBeenCalled();
      expect(takeSetupCode()).toBe('ABCD-1234');
    },
  );

  it('strips a fragment holding the key on any other path, and keeps nothing', () => {
    const { win, replaceState } = fakeWindow('/login?x=1#setupCode=ABCD-1234');
    captureSetupFragment(win);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/login?x=1');
    expect(takeSetupCode()).toBeNull();
  });

  it('matches the key case-insensitively off the setup route', () => {
    const { win, replaceState } = fakeWindow('/login#SETUPCODE=ABCD-1234');
    captureSetupFragment(win);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/login');
    expect(takeSetupCode()).toBeNull();
  });

  it('leaves unrelated fragments and empty ones alone', () => {
    for (const url of ['/workbench/design#bp&s=1', '/account/badges#X', `${SETUP_ROUTE_PATH}#`]) {
      const { win, replaceState } = fakeWindow(url);
      captureSetupFragment(win);
      expect(replaceState).not.toHaveBeenCalled();
    }
    expect(takeSetupCode()).toBeNull();
  });

  it('is imported first by main.tsx, before the router exists', () => {
    const src = readFileSync('src/web/main.tsx', 'utf8');
    expect(src.split('\n')[0]).toBe("import './lib/setup-code-capture.ts';");
    expect(readFileSync('src/web/lib/setup-code-capture.ts', 'utf8')).toContain(
      'captureSetupFragment();',
    );
  });

  it('leaves no fragment before any navigation, and never writes storage, cookies or the sign-in link', () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const { win, replaceState } = fakeWindow(`${SETUP_ROUTE_PATH}?badge=b1#setupCode=SECR-ET99`);
    captureSetupFragment(win);
    const urlAfter = replaceState.mock.calls[0]?.[2] as string;
    expect(urlAfter).not.toContain('#');
    expect(urlAfter).not.toContain('SECR');
    expect(local).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    // The root guard passes location.href (hash included) to requireSession.
    const href = loginHref(`${SETUP_ROUTE_PATH}/?badge=b1#setupCode=SECR-ET99`);
    expect(href).not.toMatch(/SECR|%23/);
    expect(loginHref('/Account/Badges/Setup#setupCode=SECR-ET99')).not.toMatch(/SECR|%23/);
  });
});
