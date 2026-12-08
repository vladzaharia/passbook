import { describe, expect, it } from 'vitest';
import { acceptedCodesFor, codeAccepted, codeKindOf, refusedKinds } from './accepted-codes.ts';
import { ACCEPTED_CODE_KINDS } from './contracts/accepted-codes.ts';

describe('acceptedCodesFor stored layers', () => {
  const bad = (v: unknown) => v as never;
  it('treats null and undefined as inherit', () => {
    expect(acceptedCodesFor({ pass: null, scanner: undefined, org: ['live'] })).toEqual({
      kinds: ['live'],
      from: { pass: null, door: null },
    });
  });
  it('accepts nothing from an invalid layer: a bad string, a non-array, a duplicate, an empty set', () => {
    for (const v of ['nope', { 0: 'live' }, ['live', 'live'], [], ['bogus']])
      expect(acceptedCodesFor({ pass: bad(v), org: ['live'] }).kinds).toEqual([]);
    expect(acceptedCodesFor({ scanner: bad('live'), template: ['live'] }).kinds).toEqual([]);
    expect(acceptedCodesFor({ org: bad('live') }).kinds).toEqual([]);
  });
  it('a null layer does not hide the next one', () => {
    expect(acceptedCodesFor({ pass: null, template: ['live', 'print'] }).kinds).toEqual([
      'live',
      'print',
    ]);
  });
});

describe('acceptedCodesFor', () => {
  it('falls back to the org default, all five when unset', () => {
    expect(acceptedCodesFor({})).toEqual({
      kinds: [...ACCEPTED_CODE_KINDS],
      from: { pass: null, door: null },
    });
    expect(acceptedCodesFor({ org: ['secure-nfc', 'live'] }).kinds).toEqual(['live', 'secure-nfc']);
  });

  it('intersects every layer that holds a set (D5)', () => {
    expect(acceptedCodesFor({ template: ['print'], pass: ['live'] })).toEqual({
      kinds: [],
      from: { pass: 'pass', door: null },
    });
    expect(acceptedCodesFor({ event: ['live', 'print'], scanner: ['typed', 'print'] })).toEqual({
      kinds: ['print'],
      from: { pass: null, door: 'scanner' },
    });
  });

  it('holds the org default beside the door, not only where nothing else is set', () => {
    expect(acceptedCodesFor({ org: ['live'], event: ['print'] }).kinds).toEqual([]);
    expect(acceptedCodesFor({ org: ['live', 'typed'], scanner: ['live'] }).kinds).toEqual(['live']);
    expect(acceptedCodesFor({ org: ['live'], scanner: ['live', 'typed'] }).kinds).toEqual(['live']);
  });

  it('holds a strict pass at a relaxed door', () => {
    const r = acceptedCodesFor({
      template: ['live', 'secure-nfc', 'print'],
      scanner: [...ACCEPTED_CODE_KINDS],
      event: ['live'],
    });
    expect(r).toEqual({ kinds: ['live'], from: { pass: 'template', door: 'scanner' } });
    expect(acceptedCodesFor({ pass: ['live'], scanner: [...ACCEPTED_CODE_KINDS] }).kinds).toEqual([
      'live',
    ]);
  });

  it('returns an empty set when the layers share nothing', () => {
    expect(acceptedCodesFor({ pass: ['secure-nfc'], scanner: ['print'] }).kinds).toEqual([]);
  });

  it('derives per template without a pass, as the customer screen does', () => {
    expect(
      acceptedCodesFor({ org: ['live', 'typed'], template: ['live', 'typed'], event: ['typed'] }),
    ).toEqual({
      kinds: ['typed'],
      from: { pass: 'template', door: 'event' },
    });
  });

  it('treats null as unset', () => {
    expect(
      acceptedCodesFor({ pass: null, template: ['live'], scanner: null, event: null }).kinds,
    ).toEqual(['live']);
  });
});

describe('codeKindOf', () => {
  it('classifies each read', () => {
    expect(codeKindOf({ kind: 'rolling' })).toBe('live');
    expect(codeKindOf({ kind: 'tag', assurance: 'secure' })).toBe('secure-nfc');
    expect(codeKindOf({ kind: 'tag', assurance: 'basic' })).toBe('basic-nfc');
    expect(codeKindOf({ kind: 'print', method: 'camera' })).toBe('print');
    expect(codeKindOf({ kind: 'print', method: 'wedge' })).toBe('print');
    expect(codeKindOf({ kind: 'static' })).toBe('static');
  });

  it('calls a QuadCode typed by hand typed, never live', () => {
    expect(codeKindOf({ kind: 'print', method: 'manual' })).toBe('typed');
  });
});

describe('codeAccepted and refusedKinds', () => {
  it('never counts a static code as a member', () => {
    expect(codeAccepted([...ACCEPTED_CODE_KINDS], 'static')).toBe(false);
    expect(codeAccepted(['typed'], 'typed')).toBe(true);
    expect(codeAccepted(['typed'], 'print')).toBe(false);
  });

  it('lists what a roster entry refuses, absent when nothing', () => {
    expect(refusedKinds([...ACCEPTED_CODE_KINDS])).toBeUndefined();
    expect(refusedKinds(['live', 'secure-nfc'])).toEqual(['basic-nfc', 'typed', 'print']);
  });
});
