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
  it('moves the fragment into memory and replaces the URL without it', () => {
    const { win, replaceState } = fakeWindow(`${SETUP_ROUTE_PATH}?badge=b1#ABCD-1234`);
    captureSetupFragment(win);
    expect(replaceState).toHaveBeenCalledWith(null, '', `${SETUP_ROUTE_PATH}?badge=b1`);
    expect(takeSetupCode()).toBe('ABCD-1234');
    expect(takeSetupCode()).toBeNull();
  });

  it('ignores other paths and an empty fragment', () => {
    const other = fakeWindow('/account/badges#X');
    captureSetupFragment(other.win);
    const empty = fakeWindow(`${SETUP_ROUTE_PATH}#`);
    captureSetupFragment(empty.win);
    expect(other.replaceState).not.toHaveBeenCalled();
    expect(empty.replaceState).not.toHaveBeenCalled();
    expect(takeSetupCode()).toBeNull();
  });

  it('runs before the router is created', () => {
    const src = readFileSync('src/web/main.tsx', 'utf8');
    const capture = src.indexOf('captureSetupFragment()');
    expect(capture).toBeGreaterThan(-1);
    expect(capture).toBeLessThan(src.indexOf('createAppRouter('));
  });

  it('never writes the code to storage, cookies or the sign-in link', () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    captureSetupFragment(fakeWindow(`${SETUP_ROUTE_PATH}?badge=b1#SECRET9`).win);
    expect(local).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    // The root guard passes location.href (hash included) to requireSession.
    const href = loginHref(`${SETUP_ROUTE_PATH}?badge=b1#SECRET9`);
    expect(href).not.toContain('SECRET9');
    expect(href).not.toContain('%23');
    expect(href).toBe(`/login?next=${encodeURIComponent(`${SETUP_ROUTE_PATH}?badge=b1`)}`);
    expect(document.referrer).not.toContain('SECRET9');
    expect(SETUP_FRAGMENT_KEY).toBe('setupCode');
  });
});
