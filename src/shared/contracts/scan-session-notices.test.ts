import { describe, expect, it } from 'vitest';
import { ScanSessionStatusShape } from './scan-session-notices.ts';
import { ScanSessionReadSchema } from './scan-session-read.ts';

const note = (extra: Record<string, unknown> = {}) => ({
  id: '01900000-0000-7000-8000-000000000001',
  title: 'Scans failing',
  body: 'We are on it.',
  status: 'identified',
  impact: 'outage',
  updatedAt: 1,
  ...extra,
});

describe('session notices read tolerance', () => {
  it('drops a note with an unknown status or impact, trims extras, and keeps the rest', () => {
    const read = ScanSessionReadSchema.shape.notices;
    const items = [note({ status: 'future' }), note(), note(), note(), note({ impact: 'x' })];
    expect(read.parse(items)).toHaveLength(3);
    expect(read.parse([note({ impact: 'future' })])).toEqual([]);
  });
  it('reads anything that is not a list as no notices, while the strict form refuses', () => {
    expect(ScanSessionReadSchema.shape.notices.parse('broken')).toBeUndefined();
    expect(ScanSessionReadSchema.shape.notices.parse(undefined)).toBeUndefined();
    expect(ScanSessionStatusShape.notices.safeParse([note({ status: 'future' })]).success).toBe(
      false,
    );
    expect(ScanSessionStatusShape.notices.safeParse([note(), note(), note(), note()]).success).toBe(
      false,
    );
  });
});
