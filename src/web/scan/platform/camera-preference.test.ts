import { beforeEach, describe, expect, it } from 'vitest';
import { cameraKey, ownCamera, setOwnCamera } from './camera-preference.ts';

beforeEach(() => localStorage.clear());

describe('own camera choice', () => {
  it('is kept per scanner and per staff member', () => {
    setOwnCamera(cameraKey('S1', 'A'), 'off');
    expect(ownCamera(cameraKey('S1', 'A'))).toBe('off');
    expect(ownCamera(cameraKey('S1', 'B'))).toBeNull();
    expect(ownCamera(cameraKey('S2', 'A'))).toBeNull();
    expect(ownCamera(cameraKey('S1', null))).toBeNull();
  });
});
