import { describe, expect, it } from 'vitest';
import { approvalLabel } from './history-row.ts';

describe('approvalLabel', () => {
  it('names the tapper alone for their own approval', () => {
    expect(approvalLabel('Maya', null)).toBe('Maya');
    expect(approvalLabel(null, null)).toBeNull();
  });

  it('names the tapper for the person approved for, no PIN', () => {
    expect(approvalLabel('Maya', 'Sam')).toBe('Maya for Sam, no PIN');
  });
});
