import { describe, expect, it } from 'vitest';
import { doneProps } from './wizard-result.tsx';

const base = { title: 'Copy your key', onDone: () => {} };

describe('doneProps', () => {
  it('keeps the buddy, its check and "Done" for a done result, body or not', () => {
    expect(doneProps(base)).toMatchObject({ buddy: true, check: true, doneLabel: 'Done' });
    expect(doneProps({ ...base, onDone: undefined, body: <p>Made</p> })).toMatchObject({
      buddy: true,
      check: true,
    });
  });

  it('drops the buddy on a reveal and says "I saved it", from the kind alone', () => {
    expect(doneProps({ ...base, kind: 'reveal' })).toMatchObject({
      buddy: false,
      doneLabel: 'I saved it',
    });
    expect(doneProps({ ...base, kind: 'reveal', doneLabel: 'Close' }).doneLabel).toBe('Close');
  });

  it('keeps the buddy without a check on a notice', () => {
    expect(doneProps({ ...base, kind: 'notice' })).toMatchObject({
      buddy: true,
      check: false,
      doneLabel: 'Done',
    });
  });
});
