import { describe, expect, it } from 'vitest';
import type { ConnectionLinkedPort } from '../types.ts';
import {
  type CursorState,
  decodeCursor,
  encodeCursor,
  MAX_CURSOR_CHARS,
  MAX_GONE_CHARS,
} from './cursor.ts';
import { harness } from './harness.ts';
import connector from './index.ts';
import { GONE_FRESH_MS } from './snapshot.ts';

const base = { baseUrl: 'https://api.example.com/v1' };
const config = (extra: Record<string, unknown> = {}) => ({
  ...base,
  list: { path: '/m', pagination: { style: 'page' }, ...extra },
});

/** The passes table as the core leaves it: a linked set, and the time each applied record was stamped. */
function table(linked: string[]) {
  const refs = new Set(linked);
  const stamp = new Map<string, number>();
  const seen = (r: string, since: number) => (stamp.get(r) ?? -1) >= since;
  const port: ConnectionLinkedPort = {
    refs: async (after, limit) =>
      [...refs]
        .sort()
        .filter((r) => r > after)
        .slice(0, limit),
    unseen: async (after, limit, since) =>
      [...refs]
        .sort()
        .filter((r) => r > after && !seen(r, since))
        .slice(0, limit),
    counts: async (since) => ({
      linked: refs.size,
      seen: [...refs].filter((r) => seen(r, since)).length,
      unseen: [...refs].filter((r) => !seen(r, since)).length,
    }),
  };
  return { refs, stamp, port };
}

/** A harness whose clock and API data the test moves; pages of two records. */
function setup(linked: string[], extra: Record<string, unknown> = {}, ignorePaging = false) {
  const t = table(linked);
  const clock = { now: 1000 };
  let data: string[] = [];
  const h = harness(
    config(extra),
    {},
    (url) => {
      const n = ignorePaging ? 1 : Number(url.searchParams.get('page') ?? '1');
      return { body: { items: data.slice((n - 1) * 2, n * 2).map((id) => ({ id })) } };
    },
    undefined,
    { now: () => clock.now },
  );
  const ctx = { ...h.ctx, linked: t.port };
  /** One run of the sync: pages until `hasMore` ends, applying each page the way the core does. */
  async function run(cursor: string | null, now: number, listed?: string[]) {
    clock.now = now;
    if (listed) data = listed;
    const missing: string[] = [];
    const notes: string[] = [];
    const trace: { n: number; total: number | undefined; state: CursorState }[] = [];
    let at = cursor;
    for (let i = 0; i < 40; i++) {
      const res = await connector.listChanges?.(ctx, at);
      if (!res) throw new Error('no listChanges');
      for (const c of res.changes) {
        if (c.missing) {
          missing.push(c.ref);
          t.refs.delete(c.ref);
        } else if (t.refs.has(c.ref)) t.stamp.set(c.ref, now);
      }
      if (res.note) notes.push(res.note);
      trace.push({
        n: res.changes.length,
        total: res.missingTotal,
        state: decodeCursor(res.cursor).state,
      });
      at = res.cursor;
      if (!res.hasMore) return { cursor: at, missing, notes, trace };
    }
    throw new Error('did not stop');
  }
  return { ...t, run, logs: h.logs };
}

describe('http-json snapshot cursor', () => {
  it('round-trips the pass marks and the removals position', () => {
    const state = { p: null, h: 5, f: 1700000000000, g: 1699999000000, t: 12, x: '' };
    expect(decodeCursor(encodeCursor(state)).state).toEqual(state);
    const at = { ...state, x: btoa('ref-9') };
    expect(decodeCursor(encodeCursor(at)).state).toEqual(at);
  });

  it('decodes a cursor written before the marks existed', () => {
    const old = `r2.${btoa(JSON.stringify({ p: { n: 2, k: 1 }, h: 7 })).replace(/=+$/, '')}`;
    expect(decodeCursor(old)).toEqual({ state: { p: { n: 2, k: 1 }, h: 7 }, damaged: false });
  });

  it('stays under the cap with the largest page state, and refuses a removals position too long', () => {
    const p = { c: 'a'.repeat(4000), k: 3, s: 's'.repeat(41) };
    expect(encodeCursor({ p, h: 1, f: 1, g: 1, t: 1000 }).length).toBeLessThan(MAX_CURSOR_CHARS);
    expect(() => encodeCursor({ p: null, x: 'x'.repeat(MAX_GONE_CHARS + 1) })).toThrow(
      expect.objectContaining({ code: 'INVALID_PAYLOAD' }),
    );
    expect(encodeCursor({ p: null, x: 'x'.repeat(MAX_GONE_CHARS) }).length).toBeLessThan(
      MAX_CURSOR_CHARS,
    );
  });
});

describe('http-json snapshot passes', () => {
  it('rule 19: an old cursor ends its pass without a mark, and the next complete pass only sets g', async () => {
    const s = setup(['a', 'b', 'c']);
    const old = `r2.${btoa(JSON.stringify({ p: { n: 2, k: 1 } })).replace(/=+$/, '')}`;
    const mid = await s.run(old, 10000, ['a', 'b']);
    expect(decodeCursor(mid.cursor).state).toEqual({ p: null });
    const first = await s.run(mid.cursor, 20000, ['a', 'b']);
    expect(first.missing).toEqual([]);
    expect(decodeCursor(first.cursor).state).toEqual({ p: null, g: 20000 });
  });

  it('rule 9: a pass cut by maxPages and finished next run keeps its first start', async () => {
    const s = setup(['a', 'b', 'c'], { maxPages: 1 });
    const cut = await s.run(null, 10000, ['a', 'b', 'c']);
    expect(decodeCursor(cut.cursor).state).toMatchObject({ f: 10000, t: 2 });
    const mid = await s.run(cut.cursor, 50000);
    expect(decodeCursor(mid.cursor).state).toMatchObject({ f: 10000, t: 3 });
    const done = await s.run(mid.cursor, 90000);
    expect(decodeCursor(done.cursor).state).toEqual({ p: null, g: 10000 });
  });

  it('rule 10: a repeated page ends the pass incomplete, keeps g and removes nothing', async () => {
    const s = setup(['a', 'b', 'c']);
    const one = await s.run(null, 10000, ['a', 'b', 'c']);
    expect(decodeCursor(one.cursor).state.g).toBe(10000);
    const ignoring = setup(['a', 'b', 'c'], {}, true);
    const seed = encodeCursor({ p: null, g: 10000 });
    const out = await ignoring.run(seed, 20000, ['a', 'b']);
    expect(out.missing).toEqual([]);
    expect(decodeCursor(out.cursor).state).toEqual({ p: null, g: 10000 });
    expect(ignoring.logs).toContain('rest.repeat_page');
  });

  it('rule 12: an empty list with linked passes removes nothing and notes REST_EMPTY_LIST', async () => {
    const s = setup(['a', 'b']);
    const one = await s.run(null, 10000, ['a', 'b']);
    const two = await s.run(one.cursor, 20000, []);
    expect(two.missing).toEqual([]);
    expect(two.notes.join()).toContain('REST_EMPTY_LIST');
    expect(s.logs).toContain('rest.empty_list');
    expect(decodeCursor(two.cursor).state).toEqual({ p: null, g: 10000 });
  });

  it('rule 13: a list that shares no id with the linked passes removes nothing and notes REST_NO_LINKED_MATCH', async () => {
    const s = setup(['a', 'b']);
    const one = await s.run(null, 10000, ['a', 'b']);
    const two = await s.run(one.cursor, 20000, ['x', 'y']);
    expect(two.missing).toEqual([]);
    expect(two.notes.join()).toContain('REST_NO_LINKED_MATCH');
    expect(s.logs).toContain('rest.no_linked_match');
    expect(decodeCursor(two.cursor).state).toEqual({ p: null, g: 10000, z: 1 });
  });

  it('emits removals in pages of 200 with the count still to go, and moves g only at the end', async () => {
    const refs = Array.from({ length: 450 }, (_, i) => `r${String(i).padStart(3, '0')}`);
    const s = setup(['keep', ...refs]);
    const out = await s.run(encodeCursor({ p: null, g: 10000 }), 20000, ['keep']);
    expect(out.trace.map((p) => p.n)).toEqual([1, 0, 200, 200, 50]);
    expect(out.trace.map((p) => p.total)).toEqual([undefined, undefined, 450, 250, 50]);
    expect(out.trace.map((p) => p.state.g)).toEqual([10000, 10000, 10000, 10000, 20000]);
    expect(out.trace[1]?.state.x).toBe('');
    // Rule 18c: every cursor that leaves a removals phase unfinished carries a fresh `e`.
    expect(out.trace.map((p) => p.state.e)).toEqual([undefined, 20000, 20000, 20000, undefined]);
    expect(out.missing).toHaveLength(450);
    expect(decodeCursor(out.cursor).state).toEqual({ p: null, g: 20000 });
  });

  it('rule 18d: a removals cursor with no `e` lists again as a new pass and removes nothing', async () => {
    const s = setup(['a', 'b']);
    const stale = encodeCursor({ p: null, f: 10000, g: 5000, t: 2, x: '' });
    const out = await s.run(stale, 20000, ['a', 'b']);
    expect(out.missing).toEqual([]);
    expect(s.logs).toContain('rest.removals_relist');
    expect(decodeCursor(out.cursor).state).toEqual({ p: null, g: 20000 });
  });

  it('rule 18: a cursor older than the fresh window lists again, one inside it goes straight to removals', async () => {
    const s = setup(['a', 'b', 'c']);
    const at = (e: number) => encodeCursor({ p: null, f: 10000, g: 5000, t: 2, x: '', e });
    s.stamp.set('a', 10000);
    s.stamp.set('b', 10000);
    const fresh = await s.run(at(20000 - GONE_FRESH_MS), 20000, ['a', 'b']);
    expect(fresh.missing).toEqual(['c']);
    expect(s.logs).not.toContain('rest.removals_relist');
    const s2 = setup(['a', 'b', 'c']);
    const late = await s2.run(at(20000 - GONE_FRESH_MS - 1), 20000, ['a', 'b', 'c']);
    expect(late.missing).toEqual([]);
    expect(s2.logs).toContain('rest.removals_relist');
  });
});
