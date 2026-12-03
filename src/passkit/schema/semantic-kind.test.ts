import { describe, expect, it } from 'vitest';
import { semanticKind } from './semantic-types.ts';

describe('semanticKind', () => {
  it('ignores prototype-named keys', () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty'])
      expect(semanticKind(key)).toBeUndefined();
    expect(semanticKind('passengerName')).toBe('person');
  });
});
