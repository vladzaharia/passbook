import { afterEach, describe, expect, it } from 'vitest';
import { clearModes, loadMode, modeKey, saveMode } from './mode-store.ts';

afterEach(() => sessionStorage.clear());

describe('mode store', () => {
  it('keeps a mode per scanner and staff member', () => {
    saveMode(modeKey('s1', 'a'), 'identify');
    expect(loadMode(modeKey('s1', 'a'))).toBe('identify');
    expect(loadMode(modeKey('s1', 'b'))).toBeNull();
    expect(loadMode(modeKey('s1', null))).toBeNull();
  });

  it('null forgets it, and a type switch clears every one', () => {
    saveMode(modeKey('s1', 'a'), 'identify');
    saveMode(modeKey('s1', 'a'), null);
    expect(loadMode(modeKey('s1', 'a'))).toBeNull();
    saveMode(modeKey('s1', 'a'), 'identify');
    saveMode(modeKey('s2', null), 'identify');
    clearModes();
    expect(loadMode(modeKey('s2', null))).toBeNull();
  });
});

describe('mode store lifetime', () => {
  it('survives a reload of the page (the key is in sessionStorage)', () => {
    saveMode(modeKey('s1', 'a'), 'identify');
    expect(sessionStorage.getItem(modeKey('s1', 'a'))).not.toBeNull();
    expect(loadMode(modeKey('s1', 'a'))).toBe('identify');
  });
});
