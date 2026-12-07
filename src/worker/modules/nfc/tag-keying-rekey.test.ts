import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { programTag } from './ntag424/sim/program.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice, keyJob, keyTag } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

const records = () =>
  all<{ via: string; status: string }>(
    h.db(),
    'SELECT via, status FROM nfc_tag_keying ORDER BY started_at, id',
    [],
  );

describe('a rekey of a device-keyed tag', () => {
  it('through a station replaces the record', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    await keyTag(h, d, await keyJob(h, d.scanner.id), sim);
    sim.reattach();
    const station = await h.key();
    const port = httpPort((p, b) => h.call(station.headers, p, b), { transport: 'usb' });
    await programTag(h.f.sendOf(sim), port, 'rekey');
    await h.f.expectKeysMatch(sim);
    expect(await records()).toEqual([
      { via: 'device', status: 'replaced' },
      { via: 'station', status: 'keyed' },
    ]);
  });

  it('through the same device leaves the record', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    await keyTag(h, d, await keyJob(h, d.scanner.id), sim);
    sim.reattach();
    const before = await records();
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const port = httpPort((p, b) => h.f.kit.post(d.scanner.headers, p, b), { jobId });
    await programTag(h.f.sendOf(sim), port, 'rekey');
    expect(await records()).toEqual(before);
  });
});
