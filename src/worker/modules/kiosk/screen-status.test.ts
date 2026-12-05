import { beforeEach, describe, expect, it } from 'vitest';
import { ScannerStatusChangedDataSchema } from '../../../shared/contracts/scan-help-events.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { reserveOrgCodeMiss } from './code-caps.ts';
import { resetRefusalMemory } from './network-refusal.ts';
import { sweepKioskOffline } from './offline-sweep.ts';
import { upsertKioskStatus } from './repo-status-write.ts';

let kit: ScanKit;
let baseline = 0;
beforeEach(async () => {
  resetRefusalMemory();
  queued.length = 0;
  kit = await setupScanKit();
  baseline =
    (await first<{ n: number }>(kit.env.DB, 'SELECT COALESCE(MAX(seq), 0) AS n FROM event_feed'))
      ?.n ?? 0;
});

const queued: Promise<unknown>[] = [];
const exec = {
  waitUntil: (p: Promise<unknown>) => void queued.push(p),
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const IN = '203.0.113.9';
const OUT = '198.51.100.7';

/** A paired screen in a session, as the console makes one. */
async function screen(deviceRole: 'monitor' | 'customer' | 'kiosk', cidrs: string[] = []) {
  const s = await kit.scanner({
    deviceRole,
    settings: cidrs.length > 0 ? { network: { cidrs } } : {},
  });
  const sessionId = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ templateIds: [] }), s.id],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'desk','desk','{}' FROM scanners WHERE id=?`,
    [sessionId, s.id],
  );
  return s;
}
const beat = async (headers: Record<string, string>, ip = IN) => {
  return kit.post({ ...headers, 'cf-connecting-ip': ip }, '/live/beat', undefined, exec);
};
const events = async (status?: string) =>
  (
    await all<{ scanner_id: string; data: string }>(
      kit.env.DB,
      `SELECT scanner_id, data FROM event_feed WHERE type = 'scanner.status_changed' AND seq > ? ORDER BY seq`,
      [baseline],
    )
  )
    .map((r) => ({ ...r, data: ScannerStatusChangedDataSchema.parse(JSON.parse(r.data)) }))
    .filter((r) => !status || r.data.status === status);
const sweep = () => sweepKioskOffline(jobCtxOf(kit));

describe('screen heartbeat and offline sweep', () => {
  it('goes offline once as a monitor and online on the next beat', async () => {
    const m = await screen('monitor');
    expect((await beat(m.headers)).status).toBe(204);
    kit.clock.advance(80_000);
    await sweep();
    await sweep();
    const off = await events('offline');
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ scanner_id: m.id, data: { deviceRole: 'monitor' } });
    expect((await beat(m.headers)).status).toBe(204);
    const on = await events('online');
    expect(on).toHaveLength(1);
    expect(on[0]?.data.deviceRole).toBe('monitor');
  });

  it('reports a customer screen by its own role', async () => {
    const c = await screen('customer');
    await beat(c.headers);
    kit.clock.advance(80_000);
    await sweep();
    expect((await events('offline'))[0]?.data.deviceRole).toBe('customer');
  });

  it('is silent for a revoked screen and for one that never beat', async () => {
    const gone = await screen('monitor');
    await beat(gone.headers);
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      gone.id,
    ]);
    const idle = await screen('customer');
    kit.clock.advance(200_000);
    await sweep();
    // Other tests' screens share the database; only these two must stay silent.
    expect((await events()).filter((e) => [gone.id, idle.id].includes(e.scanner_id))).toEqual([]);
  });

  it('refuses a Staff device', async () => {
    const s = await kit.scanner();
    const res = await beat(s.headers);
    expect(res.status).toBe(403);
  });
});

describe('screen network lock', () => {
  it('refuses a locked monitor from outside with SCREEN_NETWORK and one event, and admits inside', async () => {
    const m = await screen('monitor', ['203.0.113.0/24']);
    expect((await beat(m.headers, IN)).status).toBe(204);
    const res = await beat(m.headers, OUT);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe('SCREEN_NETWORK');
    await beat(m.headers, OUT);
    await Promise.all(queued);
    expect(await events('network_refused')).toHaveLength(1);
  });

  it('refuses a screen whose stored lock cannot be read', async () => {
    const m = await screen('monitor');
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ network: { cidrs: 'nope' } }),
      m.id,
    ]);
    const res = await beat(m.headers, IN);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe('SCREEN_NETWORK');
  });

  it('refuses a lock set after the screen last beat', async () => {
    const m = await screen('monitor');
    expect((await beat(m.headers, OUT)).status).toBe(204);
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ network: { cidrs: ['203.0.113.0/24'] } }),
      m.id,
    ]);
    expect((await beat(m.headers, OUT)).status).toBe(403);
  });

  it('refuses an admin session on the beat', async () => {
    const res = await kit.post(kit.admin(), '/live/beat', {
      scope: { orgId: kit.org.id, timeZone: 'UTC' },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe('SCREEN_ONLY');
  });

  it('locks the kiosk and stays silent on screens when the org code cap closes', async () => {
    const m = await screen('monitor');
    const c = await screen('customer');
    const k = await screen('kiosk');
    await beat(m.headers);
    await beat(c.headers);
    await upsertKioskStatus(
      kit.env.DB,
      { id: k.id, orgId: kit.org.id, mode: 'live' },
      {
        screen: 'home',
        batteryPct: null,
        charging: null,
        camera: 'available',
        nfcReader: null,
        ipPrefix: null,
        at: kit.clock.now(),
      },
    );
    const now = kit.clock.now();
    await run(kit.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, 199)', [
      `kiosk:code:h:${kit.org.id}:live`,
      now - (now % 3_600_000),
    ]);
    await reserveOrgCodeMiss(jobCtxOf(kit), { orgId: kit.org.id, mode: 'live' } as ScanActor);
    expect((await events('lookup_locked')).map((e) => e.scanner_id)).toEqual([k.id]);
  });

  it('lets any network in with an empty list, for a customer screen too', async () => {
    const c = await screen('customer');
    expect((await beat(c.headers, OUT)).status).toBe(204);
    const locked = await screen('customer', ['203.0.113.0/24']);
    expect((await beat(locked.headers, OUT)).status).toBe(403);
  });
});
