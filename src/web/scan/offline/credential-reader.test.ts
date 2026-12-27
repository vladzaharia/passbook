import { describe, expect, it, vi } from 'vitest';
import { credentialCache } from './credential-cache.ts';
import { credentialReader } from './credential-reader.ts';
import { credentialFixture } from './credential-test-fixtures.ts';
import { type JournalHead, type OfflineJournal, validateHead } from './journal.ts';
import { createQueueStore, type StoredRow } from './queue-store.ts';
import { type BatchApi, syncQueue } from './sync.ts';
import { createMemoryKeyValue } from './wipe.ts';

async function device(options?: Parameters<typeof credentialFixture>[0]) {
  const f = await credentialFixture(options);
  const meta = createMemoryKeyValue();
  const rows = createMemoryKeyValue<StoredRow>();
  const queue = createQueueStore(rows, null);
  let current: JournalHead | null = null;
  let time = f.now;
  const now = () => time;
  const scope = () => f.device;
  const cache = credentialCache(meta, scope, now);
  const seen = new Set<string>();
  const journal: OfflineJournal = {
    read: async () => current,
    commit: async (change) => {
      if (!validateHead(current, change)) return 'stale';
      if (seen.has(change.marker)) return 'repeat';
      await rows.set(change.row.key, change.row);
      current = change.next;
      seen.add(change.marker);
      return 'saved';
    },
  };
  const reader = credentialReader(cache, journal, scope, now);
  const reload = () => credentialReader(credentialCache(meta, scope, now), journal, scope, now);
  const install = () => cache.replace(f.download, f.stamp);
  const decide = () => reader.decide(f.input.id, f.input, null);
  return {
    ...f,
    scope,
    now,
    meta,
    rows,
    queue,
    journal,
    cache,
    reload,
    install,
    decide,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe('sealed local decisions', () => {
  it('admits only an explicitly capped standalone image without personal pages and journals it as unverified', async () => {
    const d = await device({ standalone: true });
    await d.install();
    expect((await d.cache.current())?.verified.subjects.size).toBe(0);
    expect(await d.decide()).toBe('advisory');
    expect(await d.decide()).toBe('repeat');
    const rows = await d.queue.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.door).toBe('unverified');
    expect(JSON.stringify(rows)).not.toContain('0423456789abcd');
    d.advance(600_000);
    expect(await d.decide()).toBe('online');
  });
  it.each([
    { roster: true },
    { deny: true },
    { risk: 'staffed' as const },
    { unknownCatalog: true },
  ])('refuses standalone misuse %o', async (options) => {
    const d = await device({ standalone: true, ...options });
    await d.install();
    expect(await d.decide()).toBe('online');
    expect(await d.queue.all()).toHaveLength(0);
  });
  it('stops a standalone image when its record key expires inside the policy window', async () => {
    const d = await device({ standalone: true, shortKey: true });
    await d.install();
    d.advance(1000);
    expect(await d.decide()).toBe('online');
    expect(await d.queue.all()).toHaveLength(0);
  });

  it('persists the ninth eligible membership without retaining plaintext and suppresses retaps after restart', async () => {
    const d = await device();
    expect(await d.decide()).toBe('online');
    await d.install();
    const { input } = d;
    const resumed = d.reload();
    expect(await resumed.decide(input.id, input, null)).toBe('saved');
    expect(await d.decide()).toBe('repeat');
    const rows = await d.queue.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tag?.sequence).toBe(1);
    expect(JSON.stringify(rows)).not.toContain('0423456789abcd');
    expect(JSON.stringify(rows)).not.toContain('passbook.mobile');
    expect(rows[0]?.code).toBeUndefined();
  });

  it.each([{ duplicate: true }, { risk: 'staffed' as const }, { roster: false }, { deny: true }])(
    'holds a nonrepeatable, ambiguous or denied record %o',
    async (options) => {
      const d = await device(options);
      await d.install();
      expect(await d.decide()).toBe('online');
      expect(await d.queue.all()).toHaveLength(0);
    },
  );

  it('withholds incomplete, expired, tampered and unpinned downloads', async () => {
    const d = await device();
    await d.install();
    expect(await d.cache.current()).not.toBeNull();
    const partial = structuredClone(d.download);
    partial.roster.pages = [];
    await d.cache.replace(partial, d.stamp);
    expect(await d.decide()).toBe('online');
    await d.install();
    await d.meta.remove('credential:anchor');
    expect(await d.reload().decide(d.input.id, d.input, null)).toBe('online');
    await d.install();
    d.advance(600_000);
    expect(await d.decide()).toBe('online');
  });

  it('invalidates a warm cache after another tab loses the pin or changes the server scope', async () => {
    const d = await device();
    await d.install();
    const pin = await d.meta.get('credential:anchor');
    expect(pin).toBeTruthy();
    await d.meta.set('credential:anchor', { ...Object(pin), serverScope: 'another:configuration' });
    expect(await d.decide()).toBe('online');
    expect(await d.reload().decide(d.input.id, d.input, null)).toBe('online');
    await d.install();
    await d.meta.remove('credential:anchor');
    expect(await d.decide()).toBe('online');
    expect(await d.queue.all()).toHaveLength(0);
  });

  it('holds on clock rollback, session change and a mismatched UID', async () => {
    const d = await device();
    await d.install();
    if (!d.input.tag) throw new Error('No tag');
    d.input.tag.uid = '04000000000001';
    expect(await d.decide()).toBe('online');
    d.input.tag.uid = '0423456789abcd';
    d.advance(100);
    expect(await d.cache.current()).not.toBeNull();
    d.advance(-5);
    expect(await d.decide()).toBe('online');
    d.advance(200);
    d.device.scopeKey = 'another';
    expect(await d.decide()).toBe('online');
    expect(await d.queue.all()).toHaveLength(0);
  });

  it('does not return saved when the journal is full or a competing tab advanced its head', async () => {
    const d = await device();
    await d.install();
    const fail = vi
      .spyOn(d.journal, 'commit')
      .mockRejectedValueOnce(new Error('quota'))
      .mockResolvedValueOnce('stale');
    await expect(d.decide()).rejects.toThrow('quota');
    expect(await d.decide()).toBe('online');
    expect(fail).toHaveBeenCalledTimes(2);
    expect(await d.queue.all()).toEqual([]);
  });

  it('retains a gap and reuses the identical evidence and original window after a lost response', async () => {
    const d = await device();
    await d.install();
    expect(await d.decide()).toBe('saved');
    const calls: unknown[] = [];
    const api: BatchApi = {
      batch: async (body) => {
        calls.push(body);
        if (calls.length === 1) throw new Error('offline');
        return {
          items: [
            {
              idempotencyKey: d.input.id,
              outcome: {} as never,
              tag: {
                disposition: calls.length === 2 ? 'gap' : 'verified',
                sequence: 1,
                decidedLevel: 'basic',
                sunCheck: null,
              },
            },
          ],
        };
      },
    };
    await expect(syncQueue(api, d.queue, null)).rejects.toThrow('offline');
    expect(await syncQueue(api, d.queue, null)).toEqual({ done: 0, conflicts: 0 });
    expect(await syncQueue(api, d.queue, { ...d.stamp, sig: 'other' })).toEqual({
      done: 1,
      conflicts: 0,
    });
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[1]).toEqual(calls[2]);
    expect(calls[0]).toMatchObject({ roster: { sig: d.stamp.sig } });
    expect(await d.queue.all()).toEqual([]);
  });
});
