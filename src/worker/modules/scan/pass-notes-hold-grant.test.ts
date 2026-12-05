import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { PassNote } from '../../../shared/contracts/scan-history.ts';
import { first, run } from '../../platform/db.ts';
import type * as HoldsModule from '../retention/holds.ts';
import { key, type ScanKit, setupScanKit } from './test-kit.ts';

// The pre-check says "not held" so only the grant's own hold check can refuse.
vi.mock('../retention/holds.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof HoldsModule>();
  return { ...actual, isPassHeld: vi.fn(async () => false) };
});

let kit: ScanKit;
let fake: ReturnType<typeof fakeAuth>;
let templateId: string;
beforeAll(async () => {
  kit = await setupScanKit();
  fake = fakeAuth('https://wallet.test');
  fake.bindSessions(kit.env.DB, kit.clock);
  templateId = await kit.scanTemplate('Hold grant', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

async function send(method: string, headers: Record<string, string>, p: string, payload?: unknown) {
  const { createApp } = await import('../../app.ts');
  const { createScannerStore } = await import('./auth-store.ts');
  const app = createApp({
    clock: kit.clock,
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
  });
  return app.request(
    `https://wallet.test/api/v1/scan${p}`,
    {
      method,
      headers: { ...headers, origin: 'https://wallet.test', 'content-type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    },
    kit.env,
  );
}

describe('a hold placed after the pre-check', () => {
  it('the grant refuses edit and delete and the note stays', async () => {
    const pass = await kit.scanPass(templateId);
    const staff = await kit.staff('manager', 'Mia grant');
    const scanner = await kit.scanner({
      templateIds: [templateId],
      staffId: staff.id,
      settings: { staffSignIn: true },
    });
    const base = `/passes/${pass.id}/notes`;
    const made = (await (
      await send('POST', scanner.headers, base, { body: 'Keep me', idempotencyKey: key() })
    ).json()) as PassNote;
    await run(
      kit.env.DB,
      `INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at)
       VALUES (?, ?, ?, 'platform', 'p', 'r', 1)`,
      [kit.fx.ids.id(), kit.org.id, pass.id],
    );
    for (const [method, payload] of [
      ['PATCH', { body: 'Changed' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await send(method, scanner.headers, `${base}/${made.id}`, payload);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { code?: string }).code).toBe('NOTE_HELD');
    }
    expect(await first(kit.env.DB, 'SELECT body FROM pass_notes WHERE id = ?', [made.id])).toEqual({
      body: 'Keep me',
    });
  });
});
