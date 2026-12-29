import { describe, expect, it, vi } from 'vitest';
import type {
  UnitAllocation,
  UnitReceipt,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import { unitManifestInput, unitSignature } from '../../../shared/scan-unit-signature.ts';
import { bytesToHex, recordToBase64Url } from '../../../shared/tag-record.ts';
import type { ScanInput } from '../input/types.ts';
import { type JournalHead, type OfflineJournal, validateHead } from './journal.ts';
import type { StoredRow } from './queue-store.ts';
import { syncQueue } from './sync.ts';
import { unitReader } from './unit-reader.ts';
import { unitRuntime } from './unit-runtime.ts';
import type { UnitInstall, UnitStorage } from './unit-storage.ts';

const hash = async (s: string) =>
  bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
async function pair() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const raw = await crypto.subtle.exportKey('raw', keys.publicKey);
  return { key: keys.privateKey, point: recordToBase64Url(new Uint8Array(raw)) };
}
async function fixture() {
  const [issuer, reader] = await Promise.all([pair(), pair()]);
  const now = 1_800_000_000_000;
  let time = now;
  const code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const manifest: UnitAllocation = {
    id: 'unit-1',
    orgId: 'org',
    mode: 'test',
    scopeId: 'event',
    scannerId: 'gate',
    staffId: 'staff',
    staffGeneration: 1,
    sessionId: 'session',
    generation: 1,
    scannerGeneration: 1,
    configGeneration: 1,
    sessionGeneration: 1,
    eventGeneration: 1,
    policyDigest: '1'.repeat(64),
    readerKey: reader.point,
    issuerKey: issuer.point,
    unitDigest: await hash(JSON.stringify(['PB-UNIT-CODE-1', 'unit-1', await hash(code)])),
    issuedAt: now - 60_000,
    expiresAt: now + 60_000,
    action: 'check_in',
    quantity: 1,
    source: 'camera',
  };
  const lease = {
    manifest,
    signature: await unitSignature(issuer.key, unitManifestInput(manifest)),
  };
  const rows: StoredRow[] = [];
  let head: JournalHead | null = { generation: 1, sequence: 0, floor: manifest.issuedAt };
  const journal: OfflineJournal = {
    read: async () => head,
    commit: async (change) => {
      if (!validateHead(head, change)) return 'stale';
      head = change.next;
      rows.push(change.row);
      return 'saved';
    },
  };
  const scope = { ...manifest };
  const create = () =>
    unitReader(
      journal,
      lease,
      issuer.point,
      reader.key,
      () => scope,
      () => time,
    );
  const input: ScanInput = {
    method: 'camera',
    id: '01900000-0000-7000-8000-000000000001',
    at: now,
    sig: 'read',
    code,
  };
  return {
    input,
    scope,
    issuer,
    clock: () => time,
    lease,
    create,
    rows,
    journal,
    advance: (by: number) => {
      time += by;
    },
  };
}
describe('exclusive one-ticket venue journal', () => {
  it('persists only the signed witness, refuses a second writer and freezes the exact head', async () => {
    const f = await fixture();
    const writer = f.create();
    const results = await Promise.all([writer.decide(f.input), f.create().decide(f.input)]);
    expect(results.filter((x) => x === 'saved')).toHaveLength(1);
    expect(f.rows).toHaveLength(1);
    expect(JSON.stringify(f.rows)).not.toContain(f.input.code);
    expect(await writer.freeze(null)).toBeNull();
    const receipt = (f.rows[0] as { unit: UnitReceipt }).unit;
    expect(await writer.freeze({ ...receipt, signature: '0'.repeat(128) })).toBeNull();
    expect(await writer.freeze(receipt)).toMatchObject({ sequence: 1, receipt });
    expect(await f.create().decide(f.input)).toBe('repeat');
    expect(await writer.freeze(receipt)).toBeNull();
    expect(f.rows).toHaveLength(2);
  });
  it('does not spend a lease that expired while the journal was waiting for its lock', async () => {
    const f = await fixture();
    const commit = f.journal.commit;
    vi.spyOn(f.journal, 'commit').mockImplementationOnce((change) => {
      f.advance(60_000);
      return commit(change);
    });
    expect(await f.create().decide(f.input)).toBe('online');
    expect(f.rows).toEqual([]);
  });

  it('refuses a foreign code, wrong generation, missing journal, rollback and expiry', async () => {
    const f = await fixture();
    const writer = f.create();
    expect(await writer.decide({ ...f.input, code: 'BCDEFGHIJKLMNOPQRSTUVWXYZA' })).toBe('online');
    f.scope.scannerGeneration++;
    expect(await writer.decide(f.input)).toBe('online');
    f.scope.scannerGeneration--;
    vi.spyOn(f.journal, 'read').mockResolvedValueOnce(null);
    expect(await writer.decide(f.input)).toBe('online');
    vi.spyOn(f.journal, 'commit').mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(writer.decide(f.input)).rejects.toThrow('storage unavailable');
    f.advance(-60_001);
    expect(await writer.decide(f.input)).toBe('online');
    f.advance(120_001);
    expect(await writer.decide(f.input)).toBe('online');
    expect(await writer.freeze(null)).toMatchObject({ sequence: 0, receipt: null });
    expect(await writer.decide(f.input)).toBe('repeat');
  });
});

it('recovers a lost reservation and a lost close without retrying a passage', async () => {
  const f = await fixture();
  let install: UnitInstall | undefined;
  const storage: UnitStorage = {
    read: async () => install,
    stage: async (value) => {
      install = value;
    },
    activate: async (value, lease) => {
      install = { ...value, id: lease.manifest.id, lease };
    },
    remove: async () => {
      install = undefined;
    },
  };
  const queue = {
    all: async () => [...f.rows],
    remove: async (key: string) => {
      f.rows.splice(
        f.rows.findIndex((r) => r.key === key),
        1,
      );
    },
    add: vi.fn(),
  };
  const reserve = vi
    .fn(
      async (request: import('../../../shared/contracts/scan-unit-allocation.ts').UnitRequest) => {
        const manifest = { ...f.lease.manifest, readerKey: request.readerKey };
        return {
          manifest,
          signature: await unitSignature(f.issuer.key, unitManifestInput(manifest)),
        };
      },
    )
    .mockRejectedValueOnce(new Error('lost reservation'));
  const {
    orgId,
    mode,
    scannerId,
    sessionId,
    scopeId,
    scannerGeneration,
    sessionGeneration,
    staffId,
    staffGeneration,
    configGeneration,
    eventGeneration,
    issuerKey,
  } = f.scope;
  const create = () =>
    unitRuntime({
      storage,
      queue,
      journal: f.journal,
      reserve,
      scope: () => ({
        orgId,
        mode,
        scannerId,
        sessionId,
        scopeId,
        scannerGeneration,
        sessionGeneration,
        staffId,
        staffGeneration,
        configGeneration,
        eventGeneration,
        issuerKey,
      }),
      clock: f.clock,
    });
  const input = {
    ticketId: 'ticket',
    idempotencyKey: f.input.id,
    expiresAt: f.lease.manifest.expiresAt,
  };
  await expect(create().reserve(input)).rejects.toThrow('lost reservation');
  expect(await create().state()).toBe('pending');
  expect(await create().retry()).toBe(true);
  expect(reserve.mock.calls[0]).toEqual(reserve.mock.calls[1]);
  expect(await create().decide(f.input)).toBe('saved');
  expect(await create().state()).toBe('used');
  const closeUnit = vi.fn().mockRejectedValueOnce(new Error('lost close')).mockResolvedValue({
    id: 'unit-1',
    spent: true,
    replay: true,
  });
  const api = { closeUnit, batch: vi.fn() };
  await syncQueue(api, queue, null, create().settle);
  expect(closeUnit).not.toHaveBeenCalled();
  expect(await create().freeze()).toBe(true);
  await expect(syncQueue(api, queue, null, create().settle)).rejects.toThrow('lost close');
  expect(f.rows).toHaveLength(2);
  expect(await create().state()).toBe('frozen');
  expect(await create().decide(f.input)).toBe('repeat');
  await syncQueue(api, queue, null, create().settle);
  expect(closeUnit.mock.calls[0]).toEqual(closeUnit.mock.calls[1]);
  expect(api.batch).not.toHaveBeenCalled();
  expect(f.rows).toHaveLength(0);
  expect(await create().state()).toBe('empty');
});
