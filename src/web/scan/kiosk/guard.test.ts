import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import type { KioskApi } from './api.ts';
import { deviceGone, guardKioskApi } from './guard.ts';

const err = (status: number, code: string) => new ScanApiError({ status, code, detail: 'x' });

describe('device gone', () => {
  it('is a 401 that says revoked or unauthenticated, and nothing else', () => {
    expect(deviceGone(err(401, 'SCANNER_REVOKED'))).toBe(true);
    expect(deviceGone(err(401, 'SCANNER_UNAUTHENTICATED'))).toBe(true);
    expect(deviceGone(err(401, 'x'))).toBe(false);
    expect(deviceGone(err(403, 'SCANNER_REVOKED'))).toBe(false);
    expect(deviceGone(new Error('x'))).toBe(false);
  });

  it('tells the owner once, from any call, and still throws', async () => {
    const onGone = vi.fn();
    const api = guardKioskApi(
      {
        heartbeat: async () => {
          throw err(401, 'SCANNER_REVOKED');
        },
        config: async () => {
          throw err(401, 'SCANNER_REVOKED');
        },
        live: async () => {
          throw err(500, 'server');
        },
      } as unknown as KioskApi,
      onGone,
    );
    await expect(api.live(null)).rejects.toMatchObject({ code: 'server' });
    expect(onGone).not.toHaveBeenCalled();
    await expect(api.heartbeat({ screen: 'home', camera: 'unknown' })).rejects.toBeInstanceOf(
      ScanApiError,
    );
    await expect(api.config()).rejects.toBeInstanceOf(ScanApiError);
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('tells again when a call works in between and the device then goes', async () => {
    const onGone = vi.fn();
    let gone = true;
    const api = guardKioskApi(
      {
        config: async () => {
          if (gone) throw err(401, 'SCANNER_REVOKED');
          return {};
        },
      } as unknown as KioskApi,
      onGone,
    );
    await expect(api.config()).rejects.toBeInstanceOf(ScanApiError);
    gone = false;
    await api.config();
    gone = true;
    await expect(api.config()).rejects.toBeInstanceOf(ScanApiError);
    expect(onGone).toHaveBeenCalledTimes(2);
  });
});
