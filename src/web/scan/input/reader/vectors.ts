import type { TagRead } from '../../../../shared/contracts/nfc-tag-read.ts';
import { isApduAllowed } from '../../../../shared/contracts/reader-bridge.ts';
import { type CardSession, toBytes, toHex } from './card-link.ts';
import { readTag } from './read-tag.ts';
import { ReaderError } from './reader-error.ts';

/** `test/vectors/tag-read.json`: the commands `readTag` sends and the read it gives, for Swift, Java and here. */
export interface TagReadVectors {
  note?: string;
  reads: {
    name: string;
    atr: string;
    passThrough?: boolean;
    uidOrder?: 'msb' | 'lsb';
    /** `resp` is the card's answer with its status word, or `lost` for a card that left. */
    steps: { apdu: string; resp: string }[];
    expect: TagRead | { error: string };
  }[];
}

const sorted = (value: unknown): string =>
  JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** Every transcript where `readTag` sends other commands, sends one the `read` allow-list refuses, or reads otherwise. */
export async function tagReadVectorMismatches(v: TagReadVectors): Promise<string[]> {
  const bad: string[] = [];
  for (const c of v.reads) {
    let at = 0;
    const card: CardSession = {
      atr: toBytes(c.atr),
      passThrough: c.passThrough,
      uidOrder: c.uidOrder,
      done: () => {},
      exchange: async (apdus) => {
        const hex = toHex(apdus[0] ?? new Uint8Array());
        const step = c.steps[at++];
        if (!isApduAllowed(hex, 'read', { passThrough: c.passThrough ?? true }))
          bad.push(`${c.name}: ${hex} is not on the read allow-list`);
        if (!step || step.apdu.toUpperCase() !== hex) {
          bad.push(`${c.name}: step ${at} sent ${hex}, wanted ${step?.apdu ?? 'nothing'}`);
          throw new ReaderError('CARD_LOST');
        }
        if (step.resp === 'lost') throw new ReaderError('CARD_LOST');
        return { responses: [toBytes(step.resp)] };
      },
    };
    let got: unknown;
    try {
      got = await readTag(card);
    } catch (e) {
      got = { error: e instanceof ReaderError ? e.code : String(e) };
    }
    if (sorted(got) !== sorted(c.expect)) bad.push(`${c.name}: read ${sorted(got)}`);
    if (at !== c.steps.length) bad.push(`${c.name}: ${c.steps.length - at} steps not sent`);
  }
  return bad;
}
