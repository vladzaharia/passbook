import { beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { setOutbound } from './repo-ops.ts';
import { createDemo, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
let connId: string;

beforeEach(async () => {
  kit = await makeKit();
  connId = (await createDemo(kit)).id;
});

const stored = async () =>
  (
    await first<{ delete_on_void: number }>(
      kit.env.DB,
      'SELECT delete_on_void FROM connection_outbound WHERE connection_id = ?',
      [connId],
    )
  )?.delete_on_void;
const set = (deleteOnVoid?: boolean) =>
  setOutbound(kit.env.DB, kit.org.id, connId, true, kit.clock.now(), deleteOnVoid);

describe('setOutbound delete_on_void', () => {
  it('stores 0 on a first write that leaves it out', async () => {
    await set();
    expect(await stored()).toBe(0);
  });

  it('stores 1 for true, and a later write that leaves it out keeps it', async () => {
    await set(true);
    expect(await stored()).toBe(1);
    await set();
    expect(await stored()).toBe(1);
  });

  it('stores 0 for false', async () => {
    await set(true);
    await set(false);
    expect(await stored()).toBe(0);
  });
});
