import { describe, expect, it } from 'vitest';
import vectors from '../../test/vectors/tag-record.json';
import {
  maxRecordHandles,
  type RecordChip,
  recordFits,
  type2UserBytes,
  uriRecordBytes,
} from './tag-record-fit.ts';

describe('record fit vectors', () => {
  it.each(vectors.fit.map((f, i) => [`${f.chip} link ${f.linkBytes} #${i}`, f] as const))(
    '%s',
    (_n, f) => {
      const chip = f.chip as RecordChip;
      if (chip !== 'ntag424') expect(type2UserBytes(chip)).toBe(f.userBytes);
      expect(maxRecordHandles(chip, f.linkBytes)).toBe(f.max);
      for (let n = 1; n <= 8; n++) expect(recordFits(chip, n, f.linkBytes)).toBe(f.fits[n - 1]);
    },
  );

  it('assumes the SUN link on a 424 and a short record', () => {
    expect(maxRecordHandles('ntag424')).toBe(maxRecordHandles('ntag424', 99));
    expect(maxRecordHandles('ntag424')).toBe(8);
    expect(uriRecordBytes(`https://${'a'.repeat(40)}`)).toBe(45);
    expect(() => uriRecordBytes(`https://${'a'.repeat(260)}`)).toThrow();
  });

  it('refuses counts outside 1 to 8', () => {
    expect(recordFits('ntag216', 0)).toBe(false);
    expect(recordFits('ntag216', 9)).toBe(false);
    expect(recordFits('ntag216', 1.5)).toBe(false);
  });
});
