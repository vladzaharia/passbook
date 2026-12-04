import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissStepUp, requestStepUp, stepUpState } from '../../lib/step-up.ts';
import { stepUpExit } from '../../lib/step-up-exit.ts';
import {
  consumeStepUpReturn,
  setStepUpNativeBridge,
  startStepUpSignIn,
  stepUpWindowDeps,
} from '../../lib/step-up-window.ts';
import { createStepUpBridge } from './step-up-native.ts';

type Shell = Parameters<typeof createStepUpBridge>[0];
const shellOf = (has: boolean, outcome?: 'cancelled' | 'failed' | 'unsupported') => {
  const signIn = vi.fn(async () => ({ ok: false as const, outcome: outcome ?? 'cancelled' }));
  return { shell: { has: () => has, signIn } as unknown as Shell, signIn };
};

afterEach(() => {
  setStepUpNativeBridge(null);
  dismissStepUp();
  vi.restoreAllMocks();
});

describe('scan step-up bridge', () => {
  it('uses the system sheet with the stepUp flag and the current page, not a window', async () => {
    const { shell, signIn } = shellOf(true);
    setStepUpNativeBridge(createStepUpBridge(shell));
    const open = vi.spyOn(stepUpWindowDeps, 'open');
    requestStepUp();
    startStepUpSignIn();
    expect(open).not.toHaveBeenCalled();
    expect(signIn).toHaveBeenCalledWith(`${location.pathname}${location.search}`, { stepUp: true });
    await Promise.resolve();
    expect(stepUpState().phase).toBe('asked');
  });

  it('opens a window when no bridge is registered', () => {
    const open = vi.spyOn(stepUpWindowDeps, 'open').mockReturnValue({} as Window);
    requestStepUp();
    startStepUpSignIn();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('redirects when the app has no native sign-in', () => {
    const { shell, signIn } = shellOf(false);
    setStepUpNativeBridge(createStepUpBridge(shell));
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
    requestStepUp();
    startStepUpSignIn();
    expect(signIn).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('a failed sheet says it could not check; a closed one changes nothing', async () => {
    const failed = shellOf(true, 'failed');
    setStepUpNativeBridge(createStepUpBridge(failed.shell));
    requestStepUp();
    startStepUpSignIn();
    await vi.waitFor(() => expect(stepUpState().phase).toBe('failed'));
    dismissStepUp();
    const closed = shellOf(true, 'cancelled');
    setStepUpNativeBridge(createStepUpBridge(closed.shell));
    requestStepUp();
    startStepUpSignIn();
    await Promise.resolve();
    await Promise.resolve();
    expect(stepUpState().phase).toBe('asked');
  });

  it('a break-glass sign-in stays a web page, not the system sheet', () => {
    const { shell, signIn } = shellOf(true);
    setStepUpNativeBridge(createStepUpBridge(shell));
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
    requestStepUp('/auth/breakglass');
    startStepUpSignIn();
    expect(signIn).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('a closed sheet clears the return flag, so a reload does not say Confirmed', async () => {
    const { shell } = shellOf(true, 'cancelled');
    setStepUpNativeBridge(createStepUpBridge(shell));
    requestStepUp();
    startStepUpSignIn();
    expect(sessionStorage.getItem('passbook:step-up:returned')).toBe('1');
    await vi.waitFor(() => expect(sessionStorage.getItem('passbook:step-up:returned')).toBeNull());
    expect(consumeStepUpReturn()).toBe(false);
  });
});
