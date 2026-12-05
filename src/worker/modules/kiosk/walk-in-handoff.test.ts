import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { HANDOFF_TTL_MS } from './handoff.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
let kiosk: Record<string, string>;
const post = (b: unknown, h = kiosk) => fx.kit.post(h, '/kiosk/walk-in', b);
type Answer = { screen: string; handoff?: { id: string; url?: string } };
const answer = async (b: unknown) => (await (await post(b)).json()) as Answer;
const rows = () =>
  all<{ id: string; revoked_at: number | null; opened_at: number | null }>(
    fx.kit.env.DB,
    'SELECT id, revoked_at, opened_at FROM scan_kiosk_handoffs WHERE scanner_id = ?',
    [fx.scannerId()],
  );
const open = async () =>
  (await rows())
    .filter((r) => r.revoked_at === null && r.opened_at === null)
    .map((r) => ({ id: r.id }));

beforeEach(async () => {
  fx = await setupWalkIn();
  kiosk = await fx.pair();
});
afterEach(() => vi.restoreAllMocks());

describe('a replayed walk-in and its handoff', () => {
  it('reissues inside the window while the link is unopened: one open row', async () => {
    const b = fx.body();
    const first = await answer(b);
    const again = await answer(b);
    expect(again.handoff?.id).toBeTruthy();
    expect(again.handoff?.id).not.toBe(first.handoff?.id);
    expect(await open()).toEqual([{ id: again.handoff?.id }]);
  });

  it('issues none once the first link was opened', async () => {
    const b = fx.body();
    await answer(b);
    await run(fx.kit.env.DB, 'UPDATE scan_kiosk_handoffs SET opened_at = 1 WHERE scanner_id = ?', [
      fx.scannerId(),
    ]);
    const again = await answer(b);
    expect(again.screen).toBe('welcome');
    expect(again.handoff).toBeUndefined();
    expect((await rows()).length).toBe(1);
  });

  it('issues none for a voided pass', async () => {
    const b = fx.body();
    await answer(b);
    await run(fx.kit.env.DB, "UPDATE passes SET status = 'voided' WHERE org_id = ?", [
      fx.kit.org.id,
    ]);
    const again = await answer(b);
    expect(again.handoff).toBeUndefined();
    expect((await rows()).length).toBe(1);
  });

  it('issues none after the link window', async () => {
    const b = fx.body();
    await answer(b);
    fx.kit.clock.advance(HANDOFF_TTL_MS + 1000);
    const again = await answer(b);
    expect(again.handoff).toBeUndefined();
    expect((await rows()).length).toBe(1);
  });
});

describe('a handoff on a loopback base URL', () => {
  it('is minted as http for local dev and e2e (K14 found it dropped as a ZodError)', async () => {
    fx.kit.env.PUBLIC_BASE_URL = 'http://localhost:8787';
    const res = await answer(fx.body());
    expect(res.screen).toBe('welcome');
    expect(res.handoff?.id).toBeTruthy();
    expect(res.handoff?.url).toMatch(/^http:\/\/localhost:8787\/h\//);
  });
});

describe('a handoff that fails the contract', () => {
  it('is dropped and logged by code; the walk-in still succeeds and retries leave one open row', async () => {
    fx.kit.env.PUBLIC_BASE_URL = 'http://handoff.example.test';
    const sinks = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const b = fx.body();
    const res = await post(b);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Zelda' });
    for (let i = 0; i < 2; i++) {
      const again = await post(b);
      expect(again.status).toBe(200);
      expect(((await again.json()) as Answer).handoff).toBeUndefined();
    }
    expect(await open()).toHaveLength(1);
    const text = JSON.stringify(sinks.flatMap((s) => s.mock.calls));
    expect(text).toContain('KIOSK_HANDOFF_FAILED');
    expect(text).not.toContain('handoff.example.test');
  });
});
