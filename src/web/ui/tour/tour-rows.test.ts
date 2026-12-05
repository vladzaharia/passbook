import { describe, expect, it } from 'vitest';
import { TOUR_INDEX } from '../../../generated/tour-index.ts';
import { tourRows } from './tour-rows.ts';

const v = TOUR_INDEX[0]?.version ?? 1;
const row = (over: object) => ({
  console: { tourId: 'console', status: 'started', step: 0, version: v, updatedAt: 1, ...over },
});

describe('tourRows', () => {
  it('counts done only at the current version', () => {
    expect(tourRows(row({ status: 'done' }) as never)[0]?.done).toBe(true);
    expect(tourRows(row({ status: 'done', version: v - 1 }) as never)[0]?.done).toBe(false);
  });

  it('resumes an early end from its step, not a finished or unstarted tour', () => {
    expect(tourRows(row({ status: 'dismissed', step: 2 }) as never)[0]?.started).toBe(2);
    expect(tourRows(row({ status: 'done', step: 3 }) as never)[0]?.started).toBeNull();
    expect(tourRows(row({ step: 0 }) as never)[0]?.started).toBeNull();
  });
});
