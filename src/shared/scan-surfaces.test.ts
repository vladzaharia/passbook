import { describe, expect, it } from 'vitest';
import type { ReportedScanDeviceCapabilities } from './contracts/scan-device.ts';
import {
  CONSOLE_MIN_WIDTH,
  reportedCapabilities,
  roleOfStoredSurface,
  storedSurfaceFor,
} from './scan-surfaces.ts';

describe('reportedCapabilities', () => {
  const at = (width: number, height = 800) =>
    reportedCapabilities({
      width,
      height,
      surfaces: ['phone'],
      preferred: 'phone',
    } as unknown as ReportedScanDeviceCapabilities).preferred;
  it('prefers the Console from CONSOLE_MIN_WIDTH', () => {
    expect(CONSOLE_MIN_WIDTH).toBe(640);
    expect(at(639)).toBe('phone');
    expect(at(640)).toBe('operator');
    expect(at(899)).toBe('operator');
    expect(at(900)).toBe('operator');
  });

  it('keeps a landscape phone on the Handheld under CONSOLE_MIN_HEIGHT', () => {
    expect(at(844, 479)).toBe('phone');
    expect(at(844, 480)).toBe('operator');
  });
});

describe('storedSurfaceFor', () => {
  it('keeps a Monitor a Monitor and a Customer screen a Customer screen', () => {
    expect(storedSurfaceFor('desk', null)).toBe('desk');
    expect(roleOfStoredSurface(storedSurfaceFor('desk', null))).toBe('monitor');
    expect(roleOfStoredSurface(storedSurfaceFor('customer', null))).toBe('customer');
    expect(storedSurfaceFor('operator', null)).toBe('operator');
  });
});

describe('roleOfStoredSurface', () => {
  it('names no role for an unknown or auto layout', () => {
    expect(roleOfStoredSurface('auto')).toBeNull();
    expect(roleOfStoredSurface('kiosk')).toBeNull();
    expect(roleOfStoredSurface('')).toBeNull();
  });
  it('keeps the staff layouts staff', () => {
    expect(roleOfStoredSurface('phone')).toBe('scan');
    expect(roleOfStoredSurface('operator')).toBe('scan');
  });
});
