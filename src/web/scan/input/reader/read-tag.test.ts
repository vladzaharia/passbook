import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TagReadSchema } from '../../../../shared/contracts/nfc-tag-read.ts';
import { atrInfo } from './atr.ts';
import { type CardSession, toBytes } from './card-link.ts';
import { firstNdefRecord } from './ndef.ts';
import { readTag } from './read-tag.ts';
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
    const a = card('3B8F8001804F0CA0000003060B001400000000', () => 'D4C3B2A1000104E09000');
    await readTag(a.session);
    expect(a.done()).toBe(1);
    const b = card('3B8F8001804F0CA0000003060300030000000068', () => '6300');
    await readTag(b.session).catch(() => undefined);
    expect(b.done()).toBe(1);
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

  it('reads no ID from a wrong-length answer', async () => {
    const c = card('3B8F8001804F0CA0000003060B00140000000000', () => 'AABBCC9000');
    expect(await readTag(c.session)).toEqual({ tech: 'v', type: 'type5', source: 'reader' });
  });

  it('fails the read when a 6A81 card needs pass-through on old firmware', async () => {
    const c = card(
      '3B8F8001804F0CA0000003060300030000000068',
      (a) => (a === 'FFCA000000' ? '04A1B2C3D4E5F69000' : '6A81'),
      { passThrough: false },
    );
    await expect(readTag(c.session)).rejects.toMatchObject({ code: 'READER_UNSUPPORTED' });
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
  it('reads a URI with its prefix and skips a leading unknown record', () => {
    expect(firstNdefRecord(h('D1010355046162'))).toEqual({ type: 'U', value: 'https://ab' });
    expect(firstNdefRecord(h('9101014D0051010355046162'))).toEqual({
      type: 'U',
      value: 'https://ab',
    });
  });
  it('reads UTF-16 text and refuses malformed input', () => {
    expect(firstNdefRecord(h('D1010754826 56E00480069'.replace(' ', '')))).toEqual({
      type: 'T',
      value: 'Hi',
    });
    expect(firstNdefRecord(h('D10155'))).toBeUndefined();
    expect(firstNdefRecord(h('D1010F5504'))).toBeUndefined();
    expect(firstNdefRecord(h('D1010255FF41'))).toBeUndefined();
  });
});
