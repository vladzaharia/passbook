import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TagReadSchema } from '../../../../shared/contracts/nfc-tag-read.ts';
import { atrInfo } from './atr.ts';
import { type CardSession, toBytes } from './card-link.ts';
import { firstNdefRecord } from './ndef.ts';
import { isCompleteRead, readTag } from './read-tag.ts';
import { ReaderError } from './reader-error.ts';
import { type TagReadVectors, tagReadVectorMismatches } from './vectors.ts';

const vectors = JSON.parse(readFileSync('test/vectors/tag-read.json', 'utf8')) as TagReadVectors;

const card = (atr: string, answer: (apdu: string) => string, extra: Partial<CardSession> = {}) => {
  const sent: string[] = [];
  let done = 0;
  const session: CardSession = {
    atr: toBytes(atr),
    exchange: async (apdus) => {
      const hex = Array.from(apdus[0] ?? [], (b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
      sent.push(hex);
      return { responses: [toBytes(answer(hex))] };
    },
    done: () => {
      done++;
    },
    ...extra,
  };
  return { session, sent, done: () => done };
};

describe('readTag shared vectors', () => {
  it('sends the transcript commands, only read-allowed ones, and gives the expected read', async () => {
    expect(vectors.reads.length).toBeGreaterThanOrEqual(20);
    expect(await tagReadVectorMismatches(vectors)).toEqual([]);
  });

  it('expects only reads the contract accepts', () => {
    for (const v of vectors.reads)
      if (!('error' in v.expect) && (v.expect.uid || v.expect.ndef))
        expect(TagReadSchema.safeParse(v.expect).error, v.name).toBeUndefined();
  });
});

describe('readTag', () => {
  it('ends the session on success and on error', async () => {
    const a = card('3B8F8001804F0CA0000003060B001400000000', () => 'D4C3B2A1000104E09000', {
      uidOrder: 'lsb',
    });
    await readTag(a.session);
    expect(a.done()).toBe(1);
    const b = card('3B8F8001804F0CA0000003060300030000000068', () => '6300');
    await readTag(b.session).catch(() => undefined);
    expect(b.done()).toBe(1);
  });

  it('keeps an uncertain Type 4 SELECT distinct from an absent NDEF application', async () => {
    const c = card('3B8180018080', (command) =>
      command === 'FFCA000000' ? '04A1B2C3D4E5F69000' : '6982',
    );
    expect(await readTag(c.session)).toMatchObject({ incomplete: true });
  });

  it('turns a refused command into APDU_REFUSED', async () => {
    const c: CardSession = {
      atr: toBytes('3B8F8001804F0CA0000003060B00140000000000'),
      exchange: async () => ({ responses: [], refused: 'APDU_REFUSED' }),
      done: () => {},
    };
    await expect(readTag(c)).rejects.toMatchObject({ code: 'APDU_REFUSED' });
    expect(new ReaderError('CARD_LOST').code).toBe('CARD_LOST');
  });

  it('marks a read that stopped early and tells it from a complete one', async () => {
    const c = card(
      '3B8F8001804F0CA0000003060300030000000068',
      (a) => (a === 'FFCA000000' ? '04A1B2C3D4E5F69000' : '6A81'),
      { passThrough: false },
    );
    const tag = await readTag(c.session);
    expect(tag).toMatchObject({ uid: '04A1B2C3D4E5F6', incomplete: true });
    expect(isCompleteRead(tag)).toBe(false);
    expect(isCompleteRead({ tech: 'a', source: 'reader', uid: '04A1B2C3' })).toBe(true);
    expect(c.sent).toEqual(['FFCA000000', 'FFB0000010']);
  });
});

describe('atrInfo', () => {
  it('names the technology from the standard byte or the part 4 ATS', () => {
    const t = (hex: string) => atrInfo(toBytes(hex)).tech;
    expect(t('3B8F8001804F0CA0000003060300030000000068')).toBe('a');
    expect(t('3B8F8001804F0CA0000003060600030000000068')).toBe('b');
    expect(t('3B8F8001804F0CA0000003060B00140000000068')).toBe('v');
    expect(t('3B8F8001804F0CA000000306' + '11003B0000000068')).toBe('f');
    expect(t('3B8F8001804F0CA0000003063F00030000000068')).toBe('unknown');
    expect(t('3B8180018080')).toBe('isodep');
    expect(t('')).toBe('unknown');
  });
});

describe('firstNdefRecord', () => {
  const h = (hex: string) => toBytes(hex);
  it('reads a URI with its prefix and only looks at the first record', () => {
    expect(firstNdefRecord(h('D1010355046162'))).toEqual({
      record: { type: 'U', value: 'https://ab' },
    });
    expect(firstNdefRecord(h('9101014D0051010355046162'))).toEqual({});
  });
  it('reads UTF-16 text and flags malformed input', () => {
    expect(firstNdefRecord(h('D101075482656E00480069'))).toEqual({
      record: { type: 'T', value: 'Hi' },
    });
    for (const bad of ['', 'D10155', 'D1010F5504', 'D1010255FF41', 'B1010355046162', '5101035504'])
      expect(firstNdefRecord(h(bad)), bad).toEqual({ malformed: true });
  });
});
