import { beforeAll, describe, expect, it, vi } from 'vitest';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { programTag } from './ntag424/sim/program.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { type ProgramFixture, programFixture } from './program-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let f: ProgramFixture;
beforeAll(async () => {
  f = await programFixture();
});

const uidOf = (n: number) => Uint8Array.from([0x04, 0x65, n, 0x10, 0x11, 0x22, 0x33]);
const newSim = (n: number) =>
  new Ntag424Sim({ isoInSession: 'refuse', uid: uidOf(n), random: countingRandom() });

describe('a call that names no relay', () => {
  it('cannot start a first keying', async () => {
    const { relay: _, ...bare } = await f.authority();
    await expect(programTag(f.sendOf(newSim(1)), f.port(bare), 'blank')).rejects.toMatchObject({
      code: 'TAG_PROGRAM_RELAY',
    });
  });

  it('cannot continue a hold that was relayed, nor a relayed call a hold that was not', async () => {
    const sim = newSim(2);
    const { relay: _, ...bare } = await f.authority();
    await f.finish(sim, f.port(await f.authority()));
    // A rekey with no relay starts, then the same hold continues as an API call: the two sides differ.
    const half = f.port(bare);
    const hold = { ...(await f.authority()) };
    const send = f.sendOf(sim);
    await expect(
      programTag(
        send,
        {
          ...half,
          auth: async (id, req) => {
            await half.auth(id, req);
            return f.port(hold).auth(id, req);
          },
        },
        'rekey',
      ),
    ).rejects.toMatchObject({ code: 'TAG_PROGRAM_RELAY' });
  });
});
