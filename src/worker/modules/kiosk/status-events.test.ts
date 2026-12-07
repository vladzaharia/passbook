import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { ScannerStatusChangedDataSchema } from '../../../shared/contracts/scan-help-events.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { reserveOrgCodeMiss } from './code-caps.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { markNetworkRefusal, noteNetworkRefusal, resetRefusalMemory } from './network-refusal.ts';
import { sweepKioskOffline } from './offline-sweep.ts';
import { upsertKioskStatus } from './repo-status-write.ts';

let kit: ScanKit;
let templateId: string;

let baseline = 0;
beforeEach(async () => {
  resetRefusalMemory();
  kit = await setupScanKit();
  baseline =
    (await first<{ n: number }>(kit.env.DB, 'SELECT COALESCE(MAX(seq), 0) AS n FROM event_feed'))
      ?.n ?? 0;
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

/** A kiosk in a session, as a paired one is; `pairKiosk` alone leaves it unpaired. */
async function paired(
  over: Parameters<typeof pairKiosk>[2] = {},
  options: Parameters<typeof pairKiosk>[3] = {},
) {
  const k = await pairKiosk(kit, templateId, over, options);
  const sessionId = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ templateIds: [templateId] }), k.id],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'desk','desk','{}' FROM scanners WHERE id=?`,
    [sessionId, k.id],
  );
  return k;
}
const beat = (headers: Record<string, string>) =>
  kit.post(headers, '/kiosk/heartbeat', { screen: 'home', camera: 'available' });
const events = async (status?: string) =>
  (
    await all<{ scanner_id: string; org_id: string; data: string }>(
      kit.env.DB,
      `SELECT scanner_id, org_id, data FROM event_feed WHERE type = 'scanner.status_changed' AND seq > ? ORDER BY seq`,
      [baseline],
    )
  )
    .map((r) => ({ ...r, data: ScannerStatusChangedDataSchema.parse(JSON.parse(r.data)) }))
    .filter((r) => !status || r.data.status === status);
const sweep = () => sweepKioskOffline(jobCtxOf(kit));
const seed = (k: { id: string }) =>
  upsertKioskStatus(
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

describe('offline and online', () => {
  it('goes offline once after 75 s, and online once on the next beat', async () => {
    const k = await paired();
    await beat(k.headers);
    kit.clock.advance(60_000);
    await sweep();
    expect(await events('offline')).toHaveLength(0);
    kit.clock.advance(20_000);
    await sweep();
    await sweep();
    kit.clock.advance(60_000);
    await sweep();
    const off = await events('offline');
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ scanner_id: k.id, org_id: kit.org.id });
    expect(await events('online')).toHaveLength(0);
    await beat(k.headers);
    await beat(k.headers);
    expect(await events('online')).toHaveLength(1);
    kit.clock.advance(100_000);
    await sweep();
    expect(await events('offline')).toHaveLength(2);
  });

  it('is silent for a kiosk that never beat, an unpaired one and a revoked one', async () => {
    const k = await paired();
    const unpaired = await pairKiosk(kit, templateId);
    await seed(unpaired);
    const gone = await paired();
    await seed(gone);
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      gone.id,
    ]);
    kit.clock.advance(200_000);
    await sweep();
    expect(await events()).toHaveLength(0);
    expect(k.id).toBeTruthy();
  });

  it('writes nothing with the events feed off', async () => {
    const k = await paired();
    await beat(k.headers);
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'events.feed', '"off"', 1)`,
    );
    try {
      kit.clock.advance(200_000);
      await sweep();
      expect(await events()).toHaveLength(0);
    } finally {
      await run(
        kit.env.DB,
        `DELETE FROM settings WHERE scope = 'platform' AND key = 'events.feed'`,
      );
    }
  });
});

describe('feed conditions', () => {
  const offlineWith = async (set: string, restore: string) => {
    const k = await paired();
    await beat(k.headers);
    await run(kit.env.DB, set, [kit.org.id]);
    try {
      kit.clock.advance(200_000);
      await sweep();
      return await events('offline');
    } finally {
      await run(kit.env.DB, restore, [kit.org.id]);
    }
  };

  it('writes nothing for a suspended org', async () => {
    const rows = await offlineWith(
      "UPDATE orgs SET status = 'suspended' WHERE id = ?",
      "UPDATE orgs SET status = 'active' WHERE id = ?",
    );
    expect(rows).toHaveLength(0);
  });

  it('keeps offline_at through a plain heartbeat write; only the claim clears it', async () => {
    const k = await paired();
    await beat(k.headers);
    kit.clock.advance(200_000);
    await sweep();
    await seed(k);
    const row = await first<{ offline_at: number | null }>(
      kit.env.DB,
      'SELECT offline_at FROM scan_kiosk_status WHERE scanner_id = ?',
      [k.id],
    );
    expect(row?.offline_at).not.toBeNull();
    expect(await events('online')).toHaveLength(0);
  });

  it('a failed sweep is logged with a code and does not throw', async () => {
    const errors: string[] = [];
    const base = jobCtxOf(kit);
    const ctx = {
      ...base,
      env: {
        ...kit.env,
        DB: {
          prepare: () => {
            throw new Error('down');
          },
        },
      },
      log: {
        ...base.log,
        error: (_e: string, f?: { code?: string }) => void errors.push(f?.code ?? ''),
      },
    } as unknown as typeof base;
    await expect(sweepKioskOffline(ctx)).resolves.toBeUndefined();
    expect(errors).toEqual(['KIOSK_OFFLINE_SWEEP_FAILED']);
  });
});

describe('lookup_locked', () => {
  it('fires once per lock', async () => {
    const k = await paired();
    await beat(k.headers);
    for (let i = 0; i < 5; i++) {
      const res = await kit.post(k.headers, '/kiosk/lookup', {
        kind: 'email',
        value: `n${i}@example.com`,
      });
      expect([i, res.status]).toEqual([i, 200]);
    }
    const locked = await events('lookup_locked');
    expect(locked).toHaveLength(1);
    expect(locked[0]?.scanner_id).toBe(k.id);
  });

  it('fires per kiosk of the org and mode when the org code cap closes, and not across orgs', async () => {
    const a = await paired();
    const b = await paired();
    await seed(a);
    await seed(b);
    const now = kit.clock.now();
    await run(kit.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, 199)', [
      `kiosk:code:h:${kit.org.id}:live`,
      now - (now % 3_600_000),
    ]);
    const actor = { orgId: kit.org.id, mode: 'live' } as ScanActor;
    await reserveOrgCodeMiss(jobCtxOf(kit), actor);
    const out = await events('lookup_locked');
    expect(out.map((e) => e.scanner_id).sort()).toEqual([a.id, b.id].sort());
    await reserveOrgCodeMiss(jobCtxOf(kit), actor);
    expect(await events('lookup_locked')).toHaveLength(2);
    const other = await makeOrg(kit.fx);
    await reserveOrgCodeMiss(jobCtxOf(kit), { orgId: other.id, mode: 'live' } as ScanActor);
    expect(await events('lookup_locked')).toHaveLength(2);
  });
});

describe('network_refused', () => {
  const collector = () => {
    const queued: Promise<unknown>[] = [];
    return {
      queued,
      exec: {
        waitUntil: (p: Promise<unknown>) => void queued.push(p),
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext,
    };
  };
  const lookup = (out: Record<string, string>, exec: ExecutionContext) =>
    kit.post(out, '/kiosk/lookup', { kind: 'email', value: 'a@example.com' }, exec);

  it('fires once an hour per kiosk, queued off the request and not awaited by the guard', async () => {
    const k = await paired({ network: { cidrs: ['203.0.113.0/24'] } });
    await seed(k);
    const out = { ...k.headers, 'cf-connecting-ip': '198.51.100.7' };
    const c = collector();
    expect((await lookup(out, c.exec)).status).toBe(403);
    const first = c.queued.length;
    expect((await lookup(out, c.exec)).status).toBe(403);
    const perRequest = c.queued.length - first;
    for (let i = 2; i < 100; i++) expect((await lookup(out, c.exec)).status).toBe(403);
    // Each request queues `perRequest` unrelated tasks; the claim is the one extra, queued once.
    expect(c.queued).toHaveLength(100 * perRequest + 1);
    await Promise.all(c.queued);
    expect(await events('network_refused')).toHaveLength(1);
    kit.clock.advance(3_600_001);
    await lookup(out, c.exec);
    expect(c.queued).toHaveLength(101 * perRequest + 2);
    await Promise.all(c.queued);
    expect(await events('network_refused')).toHaveLength(2);
  });

  it('queues once for one refusal however often it is noted (a redo)', async () => {
    const k = await paired();
    const c = collector();
    const error = markNetworkRefusal(new Error('refused'), {
      scannerId: k.id,
      orgId: kit.org.id,
      mode: 'live',
    });
    const ctx = { ...jobCtxOf(kit), waitUntil: (p: Promise<unknown>) => void c.queued.push(p) };
    noteNetworkRefusal(ctx, error);
    noteNetworkRefusal(ctx, error);
    expect(c.queued).toHaveLength(1);
    await Promise.all(c.queued);
  });

  it('forgets a claim that failed to write, so the next refusal tries again', async () => {
    const k = await paired();
    await seed(k);
    const c = collector();
    const error = markNetworkRefusal(new Error('refused'), {
      scannerId: k.id,
      orgId: kit.org.id,
      mode: 'live',
    });
    const real = kit.env.DB;
    const down = { ...jobCtxOf(kit), env: { ...kit.env, DB: undefined as never } };
    const ctx = { ...down, waitUntil: (p: Promise<unknown>) => void c.queued.push(p) };
    noteNetworkRefusal(ctx, error);
    await Promise.all(c.queued);
    const ok = { ...jobCtxOf(kit), env: { ...kit.env, DB: real }, waitUntil: ctx.waitUntil };
    noteNetworkRefusal(ok, error);
    expect(c.queued).toHaveLength(2);
    await Promise.all(c.queued);
    expect(await events('network_refused')).toHaveLength(1);
  });

  it('logs a failed claim with its error kind', async () => {
    const k = await paired();
    await seed(k);
    const c = collector();
    const error = markNetworkRefusal(new Error('refused'), {
      scannerId: k.id,
      orgId: kit.org.id,
      mode: 'live',
    });
    const base = jobCtxOf(kit);
    const log = vi.spyOn(base.log, 'error');
    const ctx = {
      ...base,
      env: { ...kit.env, DB: undefined as never },
      waitUntil: (p: Promise<unknown>) => void c.queued.push(p),
    };
    noteNetworkRefusal(ctx, error);
    await Promise.all(c.queued);
    expect(log).toHaveBeenCalledWith(
      'kiosk.status_event.failed',
      expect.objectContaining({ code: 'KIOSK_STATUS_EVENT_FAILED', kind: expect.any(String) }),
    );
  });
});
