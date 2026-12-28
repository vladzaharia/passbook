import { expect } from 'vitest';
import type { DeviceCapture } from '../../../shared/credential-device-test-fixtures.ts';
import { credentialCache } from './credential-cache.ts';
import { credentialReader } from './credential-reader.ts';
import { type JournalHead, type OfflineJournal, validateHead } from './journal.ts';
import { createQueueStore, type StoredRow } from './queue-store.ts';
import { syncQueue } from './sync.ts';
import { createMemoryKeyValue } from './wipe.ts';

export const capture: DeviceCapture = async ({ scope, page, readback, id, clock, batch }) => {
  const { credentialDownload, asOf, validUntil, sig } = page;
  if (!credentialDownload || !sig) throw new Error('Missing compact download.');
  const { manifest, pages } = credentialDownload.roster;
  const permit = manifest.standalonePermit ?? pages[0]?.subjects[0]?.permit;
  if (!permit) throw new Error('Missing compact permit.');
  const device = () => ({ ...scope, sessionId: null });
  const cache = credentialCache(createMemoryKeyValue(), device, clock);
  await cache.replace(credentialDownload, {
    asOf,
    validUntil,
    sig,
    scopeKey: scope.scopeKey,
    fullAt: asOf,
  });
  const rows = createMemoryKeyValue<StoredRow>();
  const queue = createQueueStore(rows, null);
  let head: JournalHead | null = null;
  const journal: OfflineJournal = {
    read: async () => head,
    commit: async (change) => {
      if (!validateHead(head, change)) return 'stale';
      await rows.set(change.row.key, change.row);
      head = change.next;
      return 'saved';
    },
  };
  const reader = credentialReader(cache, journal, device, clock);
  const input = { id, method: 'nfc' as const, tag: readback, at: clock(), sig: id };
  expect(await reader.decide(id, input, null)).toBe(manifest.standalone ? 'advisory' : 'saved');
  const row = await rows.get(id);
  expect(row?.tag?.sequence).toBe(1);
  expect(JSON.stringify(row)).not.toContain(permit);
  expect(row).not.toHaveProperty('grant');
  expect(row?.tag).not.toHaveProperty('grant');

  // The Worker persisted a receipt but the reader did not get the first acknowledgement.
  const lost: typeof batch = async (body) => {
    await batch(body);
    throw new Error('Lost acknowledgement');
  };
  await expect(syncQueue({ batch: lost }, queue, null)).rejects.toThrow('Lost acknowledgement');
  expect(await rows.get(id)).toEqual(row);
  const synced = await syncQueue({ batch }, createQueueStore(rows, null), null);
  expect(synced).toEqual({ done: 1, conflicts: 0 });
  expect(await queue.all()).toEqual([]);
};
