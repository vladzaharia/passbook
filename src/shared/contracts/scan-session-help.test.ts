import { describe, expect, it } from 'vitest';
import { sessionHelpAvailable } from './scan-session-help.ts';

describe('sessionHelpAvailable', () => {
  it('is true only when the server says so; an absent flag reads false', () => {
    expect(sessionHelpAvailable({ help: { available: true } })).toBe(true);
    expect(sessionHelpAvailable({ help: { available: false } })).toBe(false);
    expect(sessionHelpAvailable({})).toBe(false);
  });
});
