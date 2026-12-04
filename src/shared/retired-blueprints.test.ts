import { describe, expect, it } from 'vitest';
import { currentBlueprintId } from './retired-blueprints.ts';

describe('currentBlueprintId', () => {
  it('maps a retired id to the blueprint it folded into', () => {
    expect(currentBlueprintId('starter-poster-generic')).toBe('starter-generic');
    expect(currentBlueprintId('baked:starter-poster-generic')).toBe('baked:starter-generic');
  });

  it('leaves any other id alone, inherited keys included', () => {
    expect(currentBlueprintId('starter-generic')).toBe('starter-generic');
    expect(currentBlueprintId('starter-nope')).toBe('starter-nope');
    expect(currentBlueprintId('constructor')).toBe('constructor');
  });
});
