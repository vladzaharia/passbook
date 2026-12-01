import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { updatePass } from '../passes/service.ts';

const state = vi.hoisted(() => ({ fail: false, lent: 0 }));

vi.mock('./lookup-keys.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lookup-keys.ts')>();
  return {
    ...real,
    keysOfPass: (...args: Parameters<typeof real.keysOfPass>) => {
      if (state.fail) throw new Error('index down');
      return real.keysOfPass(...args);
    },
  };
});
vi.mock('./lookup-roles.ts', () => ({ templateHasLookupRoles: async () => true }));
vi.mock('../nfc/lent-window.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../nfc/lent-window.ts')>();
  return {
    ...real,
    onGuestPlan: () => true,
    queueLentWindow: async () => {
      state.lent += 1;
    },
  };
});

let kit: Kit;
const admin = { type: 'user', id: 'admin-1' } as const;
const backfills = () =>
  kit.queue.sent.filter((m) => (m as { kind?: string }).kind === 'kiosk.lookup_backfill');

beforeEach(async () => {
  state.fail = false;
  state.lent = 0;
  kit = await setupKit();
});

describe('index hook', () => {
  it('keeps a created pass when the index write fails, and queues a reindex', async () => {
    state.fail = true;
    const pass = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    expect(pass.id).toBeTruthy();
    expect(backfills().length).toBeGreaterThan(0);
  });

  it('keeps a published update and still queues the lent window when the index write fails', async () => {
    const pass = await kit.pass({ memberName: 'Anna' });
    state.fail = true;
    await updatePass(
      jobCtxOf(kit),
      admin,
      pass.id,
      { input: { memberName: 'Anne' } },
      { scope: null },
    );
    expect(state.lent).toBe(1);
    expect(backfills().length).toBeGreaterThan(0);
  });
});
