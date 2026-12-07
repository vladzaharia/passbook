import { describe, expect, it } from 'vitest';
import { sessionFixture } from '../boot/session.test-support.ts';
import { callManagerAvailable, callStatusOf, isHelpOff } from './use-call-manager.ts';

const ready = (over: Parameters<typeof sessionFixture>[0] = {}) =>
  sessionFixture({ state: 'ready', approvals: true, help: { available: true }, ...over });

describe('callManagerAvailable', () => {
  it('shows on an open, paired scanner with approvals on', () => {
    expect(callManagerAvailable(ready(), true)).toBe(true);
  });
  it('hides, never disables, when help is not available', () => {
    expect(callManagerAvailable(ready({ state: 'not_open' }), true)).toBe(false);
    expect(callManagerAvailable(ready({ principal: 'admin' }), true)).toBe(false);
    expect(callManagerAvailable(ready(), false)).toBe(false);
  });
  it('hides up front when the server says help is unavailable or sends no flag', () => {
    expect(callManagerAvailable(ready({ help: { available: false } }), true)).toBe(false);
    expect(callManagerAvailable(ready({ help: undefined }), true)).toBe(false);
    expect(callManagerAvailable(ready({ approvals: false }), true)).toBe(true);
  });
  it('is never on a Screen or the kiosk', () => {
    const base = ready();
    for (const deviceRole of ['customer', 'monitor', 'kiosk'] as const) {
      const scanner = base.scanner && { ...base.scanner, deviceRole };
      expect(callManagerAvailable({ ...base, scanner } as never, true)).toBe(false);
    }
  });
});

describe('callStatusOf', () => {
  it('keeps waiting, claimed and none, and clears the rest', () => {
    expect(callStatusOf({ s: 'waiting' })).toBe('waiting');
    expect(callStatusOf({ s: 'claimed', name: 'Maya R.' })).toBe('claimed');
    expect(callStatusOf({ s: 'none' })).toBe('none');
    for (const s of ['idle', 'handled', 'cancelled', 'expired'] as const)
      expect(callStatusOf({ s })).toBe('idle');
  });
});

describe('isHelpOff', () => {
  it('reads the help-off codes only', () => {
    expect(isHelpOff({ code: 'HELP_FORBIDDEN' })).toBe(true);
    expect(isHelpOff({ code: 'HELP_LIMIT' })).toBe(false);
    expect(isHelpOff(new Error('x'))).toBe(false);
  });
});
