import { describe, expect, it } from 'vitest';
import { changedMessage, changedUnderEdits, withChanged } from './draft-conflicts.ts';
import { cellId } from './draft-edits.ts';
import { draftOf } from './fixtures.ts';
import { buildMatrix } from './matrix-model.ts';

const edits = { starter: { templates: 20 } };
const before = buildMatrix({ draft: draftOf(), edits });
const fresh = buildMatrix({ draft: draftOf({ starter: { templates: 15 } }) });

describe('changedUnderEdits', () => {
  it('reports a cell whose stored value changed under an edit', () => {
    expect(changedUnderEdits(edits, before, fresh)).toEqual({
      [cellId('starter', 'templates')]: { was: '10', now: '15', yours: '20' },
    });
  });

  it('ignores edits whose stored value did not change', () => {
    expect(changedUnderEdits(edits, before, buildMatrix({ draft: draftOf() }))).toEqual({});
  });
});

describe('withChanged', () => {
  const changed = changedUnderEdits(edits, before, fresh);

  it('adds a warning to the edited cell', () => {
    const out = withChanged(new Map(), changed, edits);
    expect(out.get(cellId('starter', 'templates'))).toEqual([
      { severity: 'warning', message: changedMessage({ was: '10', now: '15', yours: '20' }) },
    ]);
  });

  it('skips a cell that is no longer edited', () => {
    expect(withChanged(new Map(), changed, {}).size).toBe(0);
  });
});
