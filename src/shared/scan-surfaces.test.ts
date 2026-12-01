import { describe, expect, it } from 'vitest';
import { roleOfStoredSurface, storedSurfaceFor } from './scan-surfaces.ts';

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
