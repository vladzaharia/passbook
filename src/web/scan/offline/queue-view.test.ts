import { describe, expect, it } from 'vitest';
import type { StoredRow } from './queue-store.ts';
import { queueView } from './queue-view.ts';

const row = (over: Partial<StoredRow> = {}): StoredRow => ({
  key: 'k1',
  scannerId: 's1',
  tail: 'WX2F',
  method: 'camera',
  clientTs: 100,
  door: 'listed',
  ...over,
});

describe('the queue as the shift sheet reads it', () => {
  it('keeps when, how and the door call, and only the end of the code', () => {
    const [v] = queueView([row()]);
    expect(v).toEqual({ key: 'k1', at: 100, method: 'camera', door: 'listed', tail: 'WX2F' });
    expect(JSON.stringify(v)).not.toContain('ABCDEFGH');
  });
  it('masks compact reads even after reopening the saved queue', () => {
    const tag = {
      recordId: 'record',
      entryHash: 'entry',
      sealed: 'ciphertext',
      generation: 2,
      sequence: 3,
      stamp: { asOf: 1, validUntil: 2, sig: 'signature' },
    };
    const rows = queueView([row({ method: 'nfc', door: 'unverified', tag })]);
    expect(rows).toEqual([
      { key: 'k1', at: 100, method: 'nfc', door: 'unverified', tail: '', basic: true },
    ]);
  });
  it('keeps the order it was given', () => {
    expect(queueView([row({ key: 'a' }), row({ key: 'b' })]).map((r) => r.key)).toEqual(['a', 'b']);
  });
});
