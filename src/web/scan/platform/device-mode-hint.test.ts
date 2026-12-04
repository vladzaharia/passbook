import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindDeviceModeHint,
  flushDeviceModeHint,
  requestDeviceModeHint,
} from './device-mode-hint.ts';

let unbind: (() => void) | null = null;
afterEach(() => {
  unbind?.();
  unbind = null;
  // drain a pending ask left by a test
  unbind = bindDeviceModeHint(() => true);
  flushDeviceModeHint();
  unbind();
  unbind = null;
});

describe('device mode hint registry', () => {
  it('sends at once when the shell is bound and advertised', () => {
    const send = vi.fn(() => true);
    unbind = bindDeviceModeHint(send);
    requestDeviceModeHint();
    flushDeviceModeHint();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('waits for the shell, then sends once', () => {
    requestDeviceModeHint();
    const send = vi.fn(() => true);
    unbind = bindDeviceModeHint(send);
    flushDeviceModeHint();
    flushDeviceModeHint();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting while the feature is absent', () => {
    let on = false;
    const send = vi.fn(() => on);
    unbind = bindDeviceModeHint(send);
    requestDeviceModeHint();
    flushDeviceModeHint();
    on = true;
    flushDeviceModeHint();
    flushDeviceModeHint();
    expect(send.mock.calls.length).toBe(3);
    expect(send.mock.results.filter((r) => r.value).length).toBe(1);
  });
});
