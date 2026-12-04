import { describe, expect, it } from 'vitest';
import { formatRollingCode, rosterHash as serverRosterHash } from '../../../shared/rolling-code.ts';
import { rollingRosterForm, rosterHash } from './hash.ts';

describe('rosterHash', () => {
  it('is the first 128 bits (32 hex) of SHA-256 of the code', async () => {
    // sha256("abc") = ba7816bf 8f01cfea 414140de 5dae2223 b00361a3 96177a9c b410ff61 f20015ad
    expect(await rosterHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223');
  });

  it('hashes the trimmed UTF-8 string, so a trailing newline changes nothing', async () => {
    expect(await rosterHash('  abc\n')).toBe(await rosterHash('abc'));
  });
});

describe('rollingRosterForm', () => {
  const handle = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  it('hashes to the handle entry the server lists, whatever the value and channel', async () => {
    const listed = await serverRosterHash(handle);
    for (const [channel, value] of [
      ['G', '12345678'],
      ['A', '87654321'],
      ['W', '00000000'],
    ] as const) {
      const form = rollingRosterForm(formatRollingCode(channel, handle, value));
      expect(form).not.toBeNull();
      expect(await rosterHash(form ?? '')).toBe(listed);
    }
  });

  it('is null for a code that is not rolling', () => {
    expect(rollingRosterForm('TICKET-0001')).toBeNull();
    expect(rollingRosterForm('PBR1X')).toBeNull();
  });
});
