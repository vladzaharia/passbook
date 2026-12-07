import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import {
  finishCredentialTransfer,
  startCredentialTransfer,
} from '../passes/credential-transfer.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let templateId: string;

beforeAll(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Sync', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

const desk = () =>
  kit.scanner({ templateIds: [templateId], settings: { roleWithoutSignIn: 'desk' } });
type Target = { passId: string } | { code: string; method: 'camera' };
const item = (target: Target, body = 'Left a bag at the desk', over = {}) => ({
  target,
  body,
  idempotencyKey: key(),
  clientTs: kit.clock.now(),
  ...over,
});
const sync = (headers: Record<string, string>, items: unknown[]) =>
  kit.post(headers, '/notes/sync', { items });
const noteCount = async (passId: string) =>
  (await all(kit.env.DB, 'SELECT 1 FROM pass_notes WHERE pass_id = ?', [passId])).length;

async function transfer(passId: string) {
  const expected = await getHolderPass(kit.env.DB, passId, null);
  if (!expected) throw new Error('Missing holder source');
  const started = await startCredentialTransfer(
    jobCtxOf(kit),
    { type: 'system', id: null },
    passId,
    { holderEmail: 'next@example.test', ownerUserId: null },
    null,
    { kind: 'tenant-holder', expected },
  );
  await finishCredentialTransfer(jobCtxOf(kit), started.transferId);
}

describe('POST /scan/notes/sync', () => {
  it('saves a note queued by code and answers a replayed key with the same note', async () => {
    const pass = await kit.scanPass(templateId);
    const { headers } = await desk();
    const queued = item({ code: pass.scanCode ?? '', method: 'camera' });
    const first = (await (await sync(headers, [queued])).json()) as {
      items: { status: string; code: string; note: { id: string } }[];
    };
    expect(first).toMatchObject({
      items: [{ status: 'saved', idempotencyKey: queued.idempotencyKey }],
    });
    const again = (await (await sync(headers, [queued])).json()) as {
      items: { status: string; code: string; note: { id: string } }[];
    };
    expect(again.items[0]?.note.id).toBe(first.items[0]?.note.id);
    expect(await noteCount(pass.id)).toBe(1);
  });

  it('a key reused on another pass is not a replay', async () => {
    const [a, b] = [await kit.scanPass(templateId), await kit.scanPass(templateId)];
    const { headers } = await desk();
    const queued = item({ passId: a.id });
    await sync(headers, [queued]);
    const res = (await (await sync(headers, [{ ...queued, target: { passId: b.id } }])).json()) as {
      items: { status: string; note?: { id: string } }[];
    };
    expect(res.items[0]?.status).toBe('saved');
    expect(await noteCount(a.id)).toBe(1);
    expect(await noteCount(b.id)).toBe(1);
  });

  it('a replay on a pass that is gone is dropped like a new note', async () => {
    const pass = await kit.scanPass(templateId);
    const { headers } = await desk();
    const queued = item({ passId: pass.id });
    await sync(headers, [queued]);
    await run(kit.env.DB, 'UPDATE passes SET deleted_at = ? WHERE id = ?', [
      kit.clock.now(),
      pass.id,
    ]);
    const res = (await (await sync(headers, [queued])).json()) as {
      items: { status: string; code: string }[];
    };
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'PASS_NOT_FOUND' });
  });

  it('finishes a long batch across retries, charging only unsaved notes', async () => {
    const passes = await Promise.all(Array.from({ length: 6 }, () => kit.scanPass(templateId)));
    const { headers } = await desk();
    const items = passes.map((p) => item({ passId: p.id }));
    const real = kit.env.RL_SCAN_LOOKUP;
    type Out = { items: { status: string }[]; retryAfterMs?: number };
    try {
      kit.env.RL_SCAN_LOOKUP = fakeRateLimiter({ limit: 4 });
      const first = (await (await sync(headers, items)).json()) as Out;
      expect(first.items.map((i) => i.status)).toEqual([
        ...Array(4).fill('saved'),
        'limited',
        'limited',
      ]);
      expect(first.retryAfterMs).toBeGreaterThan(0);
      // Next window: only the two unsaved notes may cost anything.
      kit.env.RL_SCAN_LOOKUP = fakeRateLimiter({ limit: 2 });
      const second = (await (await sync(headers, items)).json()) as Out;
      expect(second.items.every((i) => i.status === 'saved')).toBe(true);
      expect(second.retryAfterMs).toBeUndefined();
    } finally {
      kit.env.RL_SCAN_LOOKUP = real;
    }
    for (const p of passes) expect(await noteCount(p.id)).toBe(1);
  });

  it('charges a code target once, as a lookup', async () => {
    const passes = await Promise.all(Array.from({ length: 3 }, () => kit.scanPass(templateId)));
    const { headers } = await desk();
    const real = kit.env.RL_SCAN_LOOKUP;
    try {
      kit.env.RL_SCAN_LOOKUP = fakeRateLimiter({ limit: 3 });
      const res = (await (
        await sync(
          headers,
          passes.map((p) => item({ code: p.scanCode ?? '', method: 'camera' })),
        )
      ).json()) as { items: { status: string }[] };
      expect(res.items.map((i) => i.status)).toEqual(['saved', 'saved', 'saved']);
    } finally {
      kit.env.RL_SCAN_LOOKUP = real;
    }
  });

  it('drops a code that names no pass, and a static code of a rolling pass', async () => {
    const pass = await kit.scanPass(templateId);
    await seedRolling(kit, pass, 600);
    const { headers } = await desk();
    const res = (await (
      await sync(headers, [
        item({ code: 'NOSUCHCODE', method: 'camera' }),
        item({ code: pass.scanCode ?? '', method: 'camera' }),
      ])
    ).json()) as { items: { code: string }[] };
    expect(res.items.map((i) => i.code)).toEqual(['NOTE_TARGET', 'NOTE_TARGET']);
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('drops a note written before the pass changed hands', async () => {
    const pass = await kit.scanPass(templateId);
    const { headers } = await desk();
    const queued = item({ passId: pass.id });
    kit.clock.advance(1000);
    await transfer(pass.id);
    const res = (await (await sync(headers, [queued])).json()) as {
      items: { status: string; code: string; note: { id: string } }[];
    };
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_HOLDER_CHANGED' });
    expect(await noteCount(pass.id)).toBe(0);
    const later = item({ passId: pass.id }, 'After the change');
    expect(
      (
        (await (await sync(headers, [later])).json()) as {
          items: { status: string; code: string; note: { id: string } }[];
        }
      ).items[0]?.status,
    ).toBe('saved');
  });

  it('refuses a Door device, a terminal, a kiosk, a customer screen and a monitor', async () => {
    const pass = await kit.scanPass(templateId);
    const door = await kit.scanner({
      templateIds: [templateId],
      settings: { roleWithoutSignIn: 'door' },
    });
    expect((await sync(door.headers, [item({ passId: pass.id })])).status).toBe(403);
    for (const options of [
      { kind: 'terminal' as const },
      { deviceRole: 'kiosk' as const },
      { deviceRole: 'customer' as const },
      { deviceRole: 'monitor' as const },
    ]) {
      const d = await kit.scanner(options);
      expect([401, 403]).toContain((await sync(d.headers, [item({ passId: pass.id })])).status);
    }
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('never logs the text', async () => {
    const pass = await kit.scanPass(templateId);
    const { headers } = await desk();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    try {
      await sync(headers, [
        item({ passId: pass.id }, 'Hidden sync text 4410'),
        item({ code: 'NOPE', method: 'camera' }, 'Hidden sync text 4411'),
      ]);
      for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain('Hidden sync');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
