import { describe, expect, it, vi } from 'vitest';
import { photoMinRole } from './member-photo.ts';

const base = { v: 1, header: {}, panels: [] };
const ctxOf = () => ({ log: { warn: vi.fn() } });

describe('photoMinRole', () => {
  it('is door only when no screen is stored or it has no photo key', () => {
    expect(photoMinRole(undefined)).toBe('door');
    expect(photoMinRole(null)).toBe('door');
    expect(photoMinRole(base)).toBe('door');
  });

  it('keeps a readable role', () => {
    expect(photoMinRole({ ...base, photo: { minRole: 'desk' } })).toBe('desk');
  });

  it('an unknown role is manager, not door, and logs the trim', () => {
    const ctx = ctxOf();
    expect(photoMinRole({ ...base, photo: { minRole: 'wizard' } }, ctx as never, 'org')).toBe(
      'manager',
    );
    expect(ctx.log.warn).toHaveBeenCalledWith('scan.display_unreadable', {
      orgId: 'org',
      code: 'SCAN_DISPLAY_TRIMMED',
    });
  });

  it('a photo key with no role is manager', () => {
    expect(photoMinRole({ ...base, photo: {} })).toBe('manager');
  });

  it('an unreadable screen is manager', () => {
    expect(photoMinRole({ ...base, stray: 1 })).toBe('manager');
  });
});
