import { beforeEach, describe, expect, it } from 'vitest';
import { KioskLiveSnapshotSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { run } from '../../platform/db.ts';
import {
  type HandoffKit,
  issued,
  openLink,
  sendScan,
  setupHandoffKit,
} from './handoff-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let h: HandoffKit;
beforeEach(async () => {
  h = await setupHandoffKit();
});

const poll = async (headers: Record<string, string>, cursor?: string | null) => {
  const res = await sendScan(
    h,
    'GET',
    `/kiosk/live${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    headers,
  );
  expect(res.status).toBe(200);
  return KioskLiveSnapshotSchema.parse(await res.json());
};

describe('GET /scan/kiosk/live', () => {
  it('starts from now with no events, then reports its own opened handoff once', async () => {
    const { kiosk, handoff } = await issued(h);
    const first = await poll(kiosk.headers);
    expect(first.events).toEqual([]);
    h.kit.clock.advance(1000);
    await openLink(h, handoff.token);
    const second = await poll(kiosk.headers, first.cursor);
    expect(second.events).toEqual([{ kind: 'handoff_opened', id: handoff.id }]);
    h.kit.clock.advance(1000);
    expect((await poll(kiosk.headers, second.cursor)).events).toEqual([]);
  });

  it('shows a kiosk only its own events', async () => {
    const { kiosk, handoff } = await issued(h);
    const other = await pairKiosk(h.kit, h.templateId);
    const start = await poll(other.headers);
    h.kit.clock.advance(1000);
    await openLink(h, handoff.token);
    expect((await poll(other.headers, start.cursor)).events).toEqual([]);
    expect(kiosk.id).not.toBe(other.id);
  });

  it('reports pause, resume and a config change', async () => {
    const k = await pairKiosk(h.kit, h.templateId);
    const start = await poll(k.headers);
    h.kit.clock.advance(1000);
    await run(h.kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      h.kit.clock.now(),
      k.id,
    ]);
    const paused = await poll(k.headers, start.cursor);
    expect(paused.events).toEqual([{ kind: 'paused' }]);
    h.kit.clock.advance(1000);
    await run(h.kit.env.DB, 'UPDATE scanners SET paused_at = NULL WHERE id = ?', [k.id]);
    await run(h.kit.env.DB, "UPDATE scanners SET time_zone = 'Europe/Paris' WHERE id = ?", [k.id]);
    const resumed = await poll(k.headers, paused.cursor);
    expect(resumed.events.map((e) => e.kind).sort()).toEqual(['config_changed', 'resumed']);
  });

  it('reads a bad cursor as none', async () => {
    const k = await pairKiosk(h.kit, h.templateId);
    const snap = await poll(k.headers, 'not-a-cursor');
    expect(snap.events).toEqual([]);
    expect(snap.cursor).toMatch(/^\d+\.\d+\.[01]$/);
  });

  it('answers while paused', async () => {
    const k = await pairKiosk(h.kit, h.templateId);
    await run(h.kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      h.kit.clock.now(),
      k.id,
    ]);
    expect((await poll(k.headers)).events).toEqual([]);
  });
});
