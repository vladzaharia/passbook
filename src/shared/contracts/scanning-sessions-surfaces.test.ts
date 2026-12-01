import { describe, expect, it } from 'vitest';
import { ScanningDeviceSchema } from './scanning-sessions.ts';

describe('workspace device allowedSurfaces', () => {
  const shape = ScanningDeviceSchema.shape.allowedSurfaces;

  it('is optional and holds only scan layouts', () => {
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse(['phone', 'operator']).success).toBe(true);
    expect(shape.safeParse(['customer']).success).toBe(false);
  });
});
