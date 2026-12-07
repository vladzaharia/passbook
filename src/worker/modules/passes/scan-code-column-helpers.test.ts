import { afterEach, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { rosterHash } from '../../../web/scan/offline/hash.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { codeHashOfColumn, rosterHashOfColumn } from './scan-code-at-rest.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, 26);
const STATES = [
  ['redact off', { redact: false }],
  ['switches on', { redact: true }],
] as const;

afterEach(() => setAtRest());

describe.each(STATES)('column helpers with %s', (_name, state) => {
  it('hash an unconverted column value as the code', async () => {
    setAtRest(state);
    expect(await codeHashOfColumn(CODE)).toBe(await sha256Hex(CODE));
    expect(await rosterHashOfColumn(CODE)).toBe(await rosterHash(CODE));
  });
});

describe('column helpers on a converted column', () => {
  it('take the digest as the code hash when the switch is on', async () => {
    setAtRest({ redact: true });
    const digest = await sha256Hex(CODE);
    expect(await codeHashOfColumn(digest)).toBe(digest);
    expect(await rosterHashOfColumn(digest)).toBe(await rosterHash(CODE));
  });

  it('hash an unconverted code column as the code', async () => {
    expect(await codeHashOfColumn(CODE)).toBe(await sha256Hex(CODE));
    expect(await rosterHashOfColumn(CODE)).toBe(await rosterHash(CODE));
  });
});
