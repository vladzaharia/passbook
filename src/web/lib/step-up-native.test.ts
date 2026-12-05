import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissStepUp, isStepUp, requestStepUp } from './step-up.ts';
import { stepUpExit } from './step-up-exit.ts';
import { installNativeStepUp } from './step-up-native.ts';
import { setStepUpNativeBridge, startStepUpSignIn, stepUpWindowDeps } from './step-up-window.ts';

const NATIVE = 'Mozilla/5.0 PassBookStaff/1.0.0 (ios)';

afterEach(() => {
  setStepUpNativeBridge(null);
  dismissStepUp();
  vi.restoreAllMocks();
});

describe('native step-up', () => {
  it('treats APP_SESSION_STEP_UP as a step-up', () => {
    expect(isStepUp({ code: 'APP_SESSION_STEP_UP' })).toBe(true);
    expect(isStepUp({ code: 'STEP_UP_REQUIRED' })).toBe(true);
    expect(isStepUp({ code: 'FORBIDDEN' })).toBe(false);
  });

  it('registers the bridge only under the app user agent', () => {
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
    const open = vi.spyOn(stepUpWindowDeps, 'open').mockReturnValue({} as Window);
    vi.spyOn(stepUpWindowDeps, 'channel').mockReturnValue({ close: vi.fn(), onmessage: null });
    installNativeStepUp('Mozilla/5.0 Safari');
    requestStepUp();
    startStepUpSignIn();
    expect(go).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalled();
  });

  it('Sign in leaves for the passkey start and returns to the same URL', () => {
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
    window.history.replaceState(null, '', '/admin/scanning?tab=sessions');
    installNativeStepUp(NATIVE);
    requestStepUp();
    startStepUpSignIn();
    expect(go).toHaveBeenCalledWith(
      '/auth/oidc/start?prompt=login&max_age=0&next=%2Fadmin%2Fscanning%3Ftab%3Dsessions',
    );
  });
});
