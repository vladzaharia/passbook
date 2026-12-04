import { describe, expect, it } from 'vitest';
import { doneNext } from './assign-words.ts';

describe('doneNext', () => {
  it('says what a tap opens for a person and for a pass', () => {
    expect(doneNext(true, 'Maya')[0]).toEqual({
      title: "It opens Maya's passes",
      line: 'A tap shows their passes.',
    });
    expect(doneNext(false, 'Maya')[0]).toEqual({
      title: 'It opens this pass',
      line: 'A tap shows the pass.',
    });
  });
});
