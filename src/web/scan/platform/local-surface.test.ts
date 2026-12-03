import { describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { consoleSurface } from './local-surface.ts';

const sessionOf = (device: Record<string, unknown> | null) =>
  ({ workspace: device && { device } }) as unknown as ScanSession;

describe('consoleSurface', () => {
  it('follows the window on an auto device, whatever the server last said', () => {
    const auto = {
      surface: 'auto',
      effectiveSurface: 'phone',
      allowedSurfaces: ['phone', 'operator'],
    };
    expect(consoleSurface(sessionOf(auto), true)).toBe(true);
    expect(consoleSurface(sessionOf({ ...auto, effectiveSurface: 'operator' }), false)).toBe(false);
  });
  it('keeps Handheld where the plan allows no Console', () => {
    const device = { surface: 'auto', effectiveSurface: 'phone', allowedSurfaces: ['phone'] };
    expect(consoleSurface(sessionOf(device), true)).toBe(false);
  });
  it('keeps the server value when the plan names no allowed surfaces', () => {
    const device = { surface: 'auto', effectiveSurface: 'phone' };
    expect(consoleSurface(sessionOf(device), true)).toBe(false);
    expect(consoleSurface(sessionOf({ ...device, effectiveSurface: 'operator' }), false)).toBe(
      true,
    );
  });
  it('keeps a pinned choice', () => {
    const pinned = (surface: string) => sessionOf({ surface, effectiveSurface: surface });
    expect(consoleSurface(pinned('operator'), false)).toBe(true);
    expect(consoleSurface(pinned('phone'), true)).toBe(false);
  });
  it('is false without a workspace or for a screen device', () => {
    expect(consoleSurface(sessionOf(null), true)).toBe(false);
    expect(consoleSurface(sessionOf({ surface: null, effectiveSurface: null }), true)).toBe(false);
  });
});
