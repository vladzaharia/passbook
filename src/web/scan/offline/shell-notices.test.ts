import { describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';

const store = new Map<string, unknown>();
vi.mock('./db.ts', () => ({ openScanDb: async () => ({}) }));
vi.mock('./wipe.ts', () => ({
  createIdbKeyValue: () => ({
    get: async (k: string) => store.get(k),
    set: async (k: string, v: unknown) => void store.set(k, v),
    remove: async (k: string) => void store.delete(k),
  }),
}));

describe('keepSession', () => {
  it('keeps no notices, so a copy read offline shows no stale chip', async () => {
    const { keepSession } = await import('./shell.ts');
    await keepSession({
      scanner: { settings: { whenOffline: 'list' } },
      csrfToken: 'x',
      notices: [{ id: 'a', title: 'Scans failing' }],
    } as unknown as ScanSession);
    const kept = store.get('session') as Record<string, unknown>;
    expect(kept.csrfToken).toBeNull();
    expect(kept.notices).toBeUndefined();
  });
});
