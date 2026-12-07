import { describe, expect, it } from 'vitest';
import {
  ACCEPTED_CODE_KINDS,
  AcceptedCodesSchema,
  addsAcceptedKind,
  LiveCodeOutcomeSchema,
  PresentedCodeSchema,
} from './accepted-codes.ts';

describe('AcceptedCodesSchema', () => {
  it('takes a non-empty set of distinct kinds', () => {
    expect(AcceptedCodesSchema.safeParse(['live', 'secure-nfc']).success).toBe(true);
    expect(AcceptedCodesSchema.safeParse([...ACCEPTED_CODE_KINDS]).success).toBe(true);
  });

  it('refuses empty, repeated and unknown kinds', () => {
    expect(AcceptedCodesSchema.safeParse([]).error?.issues[0]?.message).toBe(
      'Pick at least one code.',
    );
    expect(AcceptedCodesSchema.safeParse(['live', 'live']).error?.issues[0]?.message).toBe(
      'Each code once.',
    );
    expect(AcceptedCodesSchema.safeParse(['static']).success).toBe(false);
  });
});

describe('PresentedCodeSchema and LiveCodeOutcomeSchema', () => {
  it('adds static to the kinds, and other to the LiveCode facts', () => {
    expect(PresentedCodeSchema.options).toEqual([...ACCEPTED_CODE_KINDS, 'static']);
    expect(LiveCodeOutcomeSchema.options).toEqual(['verified', 'unverified', 'other']);
  });
});

describe('addsAcceptedKind', () => {
  it('needs a step-up only when a kind is added; unset is all five', () => {
    expect(addsAcceptedKind(['live'], ['live', 'print'])).toBe(true);
    expect(addsAcceptedKind(['live'], undefined)).toBe(true);
    expect(addsAcceptedKind(undefined, ['live'])).toBe(false);
    expect(addsAcceptedKind(['live', 'print'], ['print'])).toBe(false);
    expect(addsAcceptedKind(null, null)).toBe(false);
  });

  it('treats a value that does not parse as one that needs a step-up', () => {
    expect(addsAcceptedKind('nope', ['live'])).toBe(true);
    expect(addsAcceptedKind(['live'], 'nope')).toBe(true);
    expect(addsAcceptedKind(['live'], ['live', 'bogus'])).toBe(true);
    expect(addsAcceptedKind(['live'], { 0: 'live' })).toBe(true);
  });
});
