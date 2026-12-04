import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { PRINT_CODE_ALPHABET, SETUP_CODE_LENGTH } from '../../../shared/print-code.ts';
import {
  formatSetupCode,
  generateSetupCode,
  setupCodeMac,
  setupCodeMatches,
} from './badge-setup.ts';

const base = { orgId: 'org-1', badgeId: 'bd-1', issuedAt: 1_000, code: '23456789' };

describe('BO3 generator', () => {
  it('makes 8 symbols of the alphabet, without the dash', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateSetupCode();
      expect(code).toHaveLength(SETUP_CODE_LENGTH);
      for (const ch of code) expect(PRINT_CODE_ALPHABET).toContain(ch);
    }
    expect(formatSetupCode('23456789')).toBe('2345-6789');
  });

  it('draws every symbol about evenly', () => {
    const counts = new Map<string, number>();
    const rounds = 3000;
    for (let i = 0; i < rounds; i += 1)
      for (const ch of generateSetupCode()) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    const expected = (rounds * SETUP_CODE_LENGTH) / PRINT_CODE_ALPHABET.length;
    expect(counts.size).toBe(PRINT_CODE_ALPHABET.length);
    for (const n of counts.values()) expect(Math.abs(n - expected)).toBeLessThan(expected * 0.15);
  });

  it('redraws a byte at or above the largest multiple of the alphabet size', () => {
    const reject = 255;
    const calls: number[] = [];
    const source = (n: number) => {
      calls.push(n);
      return calls.length === 1
        ? new Uint8Array(n).fill(reject)
        : new Uint8Array(n).map((_, i) => i);
    };
    const code = generateSetupCode(source);
    expect(calls.length).toBe(2);
    expect(code).toBe(
      [...Array(SETUP_CODE_LENGTH).keys()].map((i) => PRINT_CODE_ALPHABET[i]).join(''),
    );
  });
});

describe('BO3 MAC', () => {
  it('binds org, badge, issue time and code, and is one value per spelling', async () => {
    const env = await makeEnv();
    const ref = await setupCodeMac(env, base);
    expect(ref.hash).toMatch(/^[0-9a-f]{64}$/);
    for (const changed of [
      { orgId: 'org-2' },
      { badgeId: 'bd-2' },
      { issuedAt: 1_001 },
      { code: '2345678C' },
    ])
      expect((await setupCodeMac(env, { ...base, ...changed })).hash).not.toBe(ref.hash);
    expect((await setupCodeMac(env, { ...base, code: '2345-6789' })).hash).toBe(ref.hash);
  });

  it('matches the typed code only, in any spelling, and refuses garbage', async () => {
    const env = await makeEnv();
    const stored = await setupCodeMac(env, base);
    expect(await setupCodeMatches(env, stored, { ...base, code: '2345 6789' })).toBe(true);
    expect(await setupCodeMatches(env, stored, { ...base, code: '2345678C' })).toBe(false);
    expect(await setupCodeMatches(env, stored, { ...base, code: 'short' })).toBe(false);
    expect(await setupCodeMatches(env, stored, { ...base, issuedAt: 2_000 })).toBe(false);
  });
});
