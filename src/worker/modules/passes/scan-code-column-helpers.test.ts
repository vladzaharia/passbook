import { describe, expect, it } from 'vitest';
import { rosterHash } from '../../../web/scan/offline/hash.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { codeHashOfColumn, rosterHashOfColumn } from './scan-code-at-rest.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, 26);

describe('column helpers', () => {
  it('hash an unconverted column value as the code', async () => {
    expect(await codeHashOfColumn(CODE)).toBe(await sha256Hex(CODE));
    expect(await rosterHashOfColumn(CODE)).toBe(await rosterHash(CODE));
  });
});

describe('column helpers on a converted column', () => {
  it('take the digest as the code hash when the switch is on', async () => {
    const digest = await sha256Hex(CODE);
    expect(await codeHashOfColumn(digest)).toBe(digest);
    expect(await rosterHashOfColumn(digest)).toBe(await rosterHash(CODE));
  });

  it('hash an unconverted code column as the code', async () => {
    expect(await codeHashOfColumn(CODE)).toBe(await sha256Hex(CODE));
    expect(await rosterHashOfColumn(CODE)).toBe(await rosterHash(CODE));
  });
});
