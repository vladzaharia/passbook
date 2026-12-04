// Exports ntag424/sim relay transcripts as fixtures for the station CLI's tests.
//   node tools/export-program-fixtures.ts [--out sdk/python/tests/fixtures]
// Each file is one run: `events` in order, the card's side (`card`, `lost`, `reattach`) and the relay's side
// (`server`, with the request and the answer). The keys are the simulator's fixed test keys; nothing here is
// a real secret. Counting randomness makes the output the same on every run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { countingRandom, testPlan } from '../src/worker/modules/nfc/ntag424/sim/fixtures.ts';
import { programTag, type RelayPort } from '../src/worker/modules/nfc/ntag424/sim/program.ts';
import { RelayServer } from '../src/worker/modules/nfc/ntag424/sim/relay-server.ts';
import { TagLostError } from '../src/worker/modules/nfc/ntag424/sim/state.ts';
import { Ntag424Sim } from '../src/worker/modules/nfc/ntag424/sim/tag.ts';
import { bytesToHex } from '../src/worker/modules/nfc/sun.ts';

type Event =
  | { t: 'card'; apdu: string; response: string }
  | { t: 'lost'; apdu: string }
  | { t: 'reattach' }
  | { t: 'server'; op: string; request: unknown; response: unknown };

export interface Fixture {
  name: string;
  /** The sim's UID, as the station reads it. */
  uid: string;
  /** The four-character hint the final answer carries. */
  hint: string;
  events: Event[];
}

/** One run: `tearAt` loses the tag after that command (answer lost) and holds it again until it finishes. */
export async function recordRun(name: string, tearAt?: number): Promise<Fixture> {
  const events: Event[] = [];
  const sim = new Ntag424Sim({ random: countingRandom(), isoInSession: 'refuse' });
  const uid = bytesToHex(sim.tag.uid);
  const hint = uid.slice(-4).toUpperCase();
  const server = new RelayServer(testPlan(), countingRandom());
  if (tearAt !== undefined) sim.tearAt(tearAt, 'after');

  const send = async (apdu: Uint8Array): Promise<Uint8Array> => {
    try {
      const answer = await sim.transceive(apdu);
      events.push({ t: 'card', apdu: bytesToHex(apdu), response: bytesToHex(answer) });
      return answer;
    } catch (error) {
      if (error instanceof TagLostError) events.push({ t: 'lost', apdu: bytesToHex(apdu) });
      throw error;
    }
  };
  const record = async <T>(op: string, request: unknown, run: () => Promise<T>) => {
    const response = await run();
    events.push({ t: 'server', op, request, response });
    return response;
  };
  const port: RelayPort = {
    start: async (req) =>
      record('start', req, async () => ({
        ...(await server.start(req)),
        expiresAt: 1_800_000_000_000,
      })),
    auth: (id, req) => record('auth', req, () => server.auth(id, req)),
    reauth: (id, req) => record('reauth', req, () => server.reauth(id, req)),
    probe: (id, req) => record('probe', req, () => server.probe(id, req)),
    result: (id, req) =>
      record('result', req, async () => {
        await server.result(id, req);
        return { state: 'programmed', tag: { id: 'tag-1', hint }, binding: null, refusal: null };
      }),
  };

  for (let hold = 1; hold <= 4; hold++) {
    try {
      await programTag(send, port);
      return { name, uid, hint, events };
    } catch (error) {
      if (!(error instanceof TagLostError)) throw error;
      sim.reattach();
      events.push({ t: 'reattach' });
    }
  }
  throw new Error(`${name} did not finish`);
}

export async function exportFixtures(out: string): Promise<string[]> {
  mkdirSync(out, { recursive: true });
  const runs = [
    await recordRun('program-happy'),
    // Command 10 is a ChangeKey: the answer is lost after the tag applied it, so the resume probes versions.
    await recordRun('program-tear', 10),
  ];
  return runs.map((run) => {
    const file = join(out, `${run.name}.json`);
    writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
    return file;
  });
}

if (import.meta.main) {
  const flag = process.argv.indexOf('--out');
  const out = resolve(
    flag > 0 ? (process.argv[flag + 1] as string) : 'sdk/python/tests/fixtures',
  );
  for (const file of await exportFixtures(out)) console.log(file);
}
