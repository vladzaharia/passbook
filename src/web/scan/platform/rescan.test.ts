import { describe, expect, it } from 'vitest';
import { createBus } from '../input/bus.ts';
import type { ScanEvent, Unsure } from '../machine/types.ts';
import { rosterHash } from '../offline/hash.ts';
import { createRescan } from './rescan.ts';

const CODE = 'TICKET-0001-ABCDEF';

async function setup(unsure: Unsure[]) {
  const reads: ScanEvent[] = [];
  let n = 0;
  const bus = createBus({
    dispatch: (e) => reads.push(e),
    clock: { now: () => 1 },
    ids: { id: () => `i${++n}` },
    origins: [],
  });
  return { reads, bus, rescan: createRescan(() => unsure) };
}

const entry = async (code: string): Promise<Unsure> => ({
  key: 'k1',
  sig: `h:${await rosterHash(code)}`,
  draft: { actionId: 'auto', amount: null },
  at: 1,
  state: 'retrying',
});

const sigOf = (e: ScanEvent | undefined) => (e?.type === 'read' ? e.input.sig : null);

describe('rescan after a reload', () => {
  it('stamps a repeated code with the hydrated row signature', async () => {
    const row = await entry(CODE);
    const t = await setup([row]);
    await t.rescan.take({ method: 'camera', code: CODE }, t.bus);
    expect(sigOf(t.reads[0])).toBe(row.sig);
  });

  it('leaves a different code under its own signature', async () => {
    const t = await setup([await entry(CODE)]);
    await t.rescan.take({ method: 'camera', code: 'OTHER-0002-ABCDEF' }, t.bus);
    expect(sigOf(t.reads[0])).toBe('c:OTHER-0002-ABCDEF');
  });

  it('does nothing when no hydrated row is waiting', async () => {
    const t = await setup([{ ...(await entry(CODE)), sig: 'c:memory' }]);
    expect(t.rescan.take({ method: 'camera', code: CODE }, t.bus)).toBeNull();
    expect(t.reads).toEqual([]);
  });
});
