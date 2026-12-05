import { describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { brandingOf } from './device-type-read.ts';

const ctxOf = () => {
  const warn = vi.fn();
  return { ctx: { log: { warn } } as unknown as ServiceContext, warn };
};

describe('brandingOf', () => {
  it('parses stored branding and treats an absent column as empty', () => {
    const { ctx, warn } = ctxOf();
    expect(brandingOf(ctx, 'o1', '{"accent":"#fff"}')).toEqual({ accent: '#fff' });
    expect(brandingOf(ctx, 'o1', undefined)).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  it('falls back to empty and logs a stable code when the column does not parse', () => {
    const { ctx, warn } = ctxOf();
    expect(brandingOf(ctx, 'o1', '{not json')).toEqual({});
    expect(warn).toHaveBeenCalledWith('scan.device_type.branding_invalid', {
      code: 'ORG_BRANDING_INVALID',
      orgId: 'o1',
    });
  });
});
