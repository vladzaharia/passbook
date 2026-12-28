import { expect, it } from 'vitest';
import { TAG_OFFLINE, TAG_REPAIR } from '../machine/assign-state.ts';
import { localOutcome } from '../machine/outcome.ts';
import { tagReasonLine } from './tag-lines.ts';

it('asks for re-pairing only when the local tag journal was stopped', () => {
  const paused = localOutcome('system', TAG_REPAIR, null);
  expect(tagReasonLine(paused, true)).toEqual({
    headline: 'Pair again',
    sub: 'Offline tags paused.',
  });
  expect(tagReasonLine({ ...paused, local: false }, true)).toBeNull();
  expect(tagReasonLine(localOutcome('system', 'network', null), true)).toBeNull();
  expect(tagReasonLine(localOutcome('system', TAG_OFFLINE, null), true)?.headline).toBe(
    'Tag needs a connection',
  );
});
