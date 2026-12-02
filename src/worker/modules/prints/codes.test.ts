import { describe, expect, it } from 'vitest';
import { envA } from '../../../../test/helpers/credential-keyset.ts';
import { printCodeGlobalRef, printCodeOf, printCodeRef } from './codes.ts';

const print = { id: 'print-1', passId: 'pass-1', orgId: 'org-1', mode: 'live' as const };

// Pins the derivation: a change to the message encoding, a label or the code encoding re-keys every
// printed ticket and stored reference, so it must fail here first.
describe('print code derivation vectors', () => {
  it('derives a fixed code, ref and global ref for a fixed key and print', async () => {
    const code = await printCodeOf(envA, print);
    expect(code).toBe('VKMJC9RWK55MPC77C238H7JM6TVRC7FW');
    expect(await printCodeRef(envA, 'org-1', 'live', code)).toBe(
      'db64010a664e3fd23ae9024bd160dcbcc06b0dbc30979586227e693b7367f253',
    );
    expect(await printCodeGlobalRef(envA, code)).toBe(
      '0ab4d8a49299754eb8668dbb03501d54f78e6b4115b642f2f2120272dfdb13e8',
    );
  });
});
