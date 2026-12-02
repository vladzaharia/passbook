import { describe, expect, it } from 'vitest';
import { HEADLINE_TONE, headlineOf } from './release-copy.ts';
import { credential, releaseMode } from './wallet-accounts-test-fixtures.ts';

const check = (ok: boolean) =>
  ok
    ? ({ ok: true, code: null, at: 1 } as const)
    : ({ ok: false, code: 'rejected', at: 1 } as const);
const CREDS = {
  none: [],
  passing: [credential({ lastCheck: check(true) })],
  failing: [credential({ lastCheck: check(false) })],
  unchecked: [credential({ lastCheck: null })],
  mixed: [
    credential({ id: 'a', lastCheck: check(true) }),
    credential({ id: 'b', lastCheck: null }),
  ],
};
const org = (status: 'issuing' | 'ready' | 'blocked', i = 1) => ({
  orgId: `o${i}`,
  orgName: `Org ${i}`,
  status,
  blocks: [],
});
const ORGS = {
  none: [],
  readyOnly: [org('ready')],
  issuing: [org('issuing'), org('ready', 2)],
  blockedOnly: [org('blocked')],
};

describe('headlineOf', () => {
  const released = [
    ['none', 'none', 'needs_credentials'],
    ['none', 'issuing', 'needs_credentials'],
    ['failing', 'issuing', 'credential_failing'],
    ['failing', 'none', 'credential_failing'],
    ['unchecked', 'readyOnly', 'credential_unchecked'],
    ['mixed', 'issuing', 'credential_unchecked'],
    ['passing', 'none', 'no_organizations'],
    ['passing', 'readyOnly', 'ready'],
    ['passing', 'issuing', 'issuing'],
    ['passing', 'blockedOnly', 'all_blocked'],
  ] as const;

  it.each(released)('released, credential %s, organizations %s: %s', (c, o, headline) => {
    const mode = releaseMode({ state: 'released', credentials: CREDS[c], enrolments: ORGS[o] });
    expect(headlineOf(mode)).toBe(headline);
  });

  it('never calls an empty released mode healthy', () => {
    const mode = releaseMode({ state: 'released', credentials: CREDS.passing, enrolments: [] });
    expect(HEADLINE_TONE[headlineOf(mode)]).toBe('neutral');
  });

  it('tones: success only with an organization on it', () => {
    expect(HEADLINE_TONE.issuing).toBe('success');
    expect(HEADLINE_TONE.ready).toBe('success');
    expect(HEADLINE_TONE.all_blocked).toBe('warning');
    expect(HEADLINE_TONE.credential_failing).toBe('danger');
  });

  it.each(['passing', 'none'] as const)('dark and draining stay non-healthy (%s)', (c) => {
    const dark = releaseMode({ state: 'dark', credentials: CREDS[c], enrolments: ORGS.issuing });
    const draining = releaseMode({
      state: 'draining',
      credentials: CREDS[c],
      enrolments: ORGS.issuing,
    });
    expect(headlineOf(dark)).toBe('off');
    expect(HEADLINE_TONE.off).toBe('neutral');
    expect(headlineOf(draining)).toBe('draining');
    expect(HEADLINE_TONE.draining).toBe('warning');
  });
});
