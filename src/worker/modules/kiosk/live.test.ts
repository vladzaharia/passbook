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
    // The cursor sits a few seconds back, so the next poll may repeat it once; after that it is quiet.
    h.kit.clock.advance(5000);
    const third = await poll(kiosk.headers, second.cursor);
    expect(third.events.every((e) => e.kind === 'handoff_opened' && e.id === handoff.id)).toBe(
      true,
    );
    h.kit.clock.advance(5000);
    expect((await poll(kiosk.headers, third.cursor)).events).toEqual([]);
  });

  it('pages 55 handoffs opened in the same millisecond without losing or repeating one', async () => {
    const { kiosk, pass } = await issued(h);
    const start = await poll(kiosk.headers);
    h.kit.clock.advance(1000);
    const at = h.kit.clock.now();
    for (let i = 0; i < 55; i++) {
      await run(
        h.kit.env.DB,
        `INSERT INTO scan_kiosk_handoffs (id, token_hash, org_id, mode, pass_id, scanner_id, created_at, expires_at, opened_at)
         VALUES (?, ?, ?, 'live', ?, ?, ?, ?, ?)`,
        [
          `ho-${String(i).padStart(2, '0')}`,
          `hash-${i}`,
          h.kit.org.id,
          pass.id,
          kiosk.id,
          at,
          at + 1,
          at,
        ],
      );
    }
    const seen: string[] = [];
    let cursor: string | null = start.cursor;
    for (let page = 0; page < 2; page++) {
      const snap = await poll(kiosk.headers, cursor);
      for (const e of snap.events) if (e.kind === 'handoff_opened' && e.id) seen.push(e.id);
      cursor = snap.cursor;
    }
    expect(seen).toEqual(Array.from({ length: 55 }, (_, i) => `ho-${String(i).padStart(2, '0')}`));
  });

  it('still reports a row that commits just after the poll that missed it', async () => {
    const { kiosk, handoff } = await issued(h);
    h.kit.clock.advance(1000);
    const start = await poll(kiosk.headers);
    // The open is stamped before the poll but lands after it.
    await run(h.kit.env.DB, 'UPDATE scan_kiosk_handoffs SET opened_at = ? WHERE id = ?', [
      h.kit.clock.now() - 1,
      handoff.id,
    ]);
    const next = await poll(kiosk.headers, start.cursor);
    expect(next.events).toEqual([{ kind: 'handoff_opened', id: handoff.id }]);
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
