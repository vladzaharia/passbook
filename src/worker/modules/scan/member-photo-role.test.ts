import { describe, expect, it, vi } from 'vitest';
import { photoMinRole } from './member-photo-role.ts';

const base = { v: 1, header: {}, panels: [] };
const ctxOf = () => ({ log: { warn: vi.fn() } });

describe('photoMinRole', () => {
  it('is door only when no screen is stored or it has no photo key', () => {
    expect(photoMinRole(ctxOf() as never, 'org', undefined)).toBe('door');
    expect(photoMinRole(ctxOf() as never, 'org', null)).toBe('door');
    expect(photoMinRole(ctxOf() as never, 'org', base)).toBe('door');
  });

  it('keeps a readable role', () => {
    expect(photoMinRole(ctxOf() as never, 'org', { ...base, photo: { minRole: 'desk' } })).toBe(
      'desk',
    );
  });

  it('an unknown role is manager, not door, and logs the trim', () => {
    const ctx = ctxOf();
    expect(photoMinRole(ctx as never, 'org', { ...base, photo: { minRole: 'wizard' } })).toBe(
      'manager',
    );
    expect(ctx.log.warn).toHaveBeenCalledWith('scan.display_unreadable', {
      orgId: 'org',
      code: 'SCAN_DISPLAY_TRIMMED',
    });
  });

  it('a photo key with no role is manager', () => {
    expect(photoMinRole(ctxOf() as never, 'org', { ...base, photo: {} })).toBe('manager');
  });

  it('an unreadable screen is manager', () => {
    expect(photoMinRole(ctxOf() as never, 'org', { ...base, stray: 1 })).toBe('manager');
  });
});
