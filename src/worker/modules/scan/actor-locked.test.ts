import { describe, expect, it } from 'vitest';
import { acceptedCodesFor } from '../../../shared/accepted-codes.ts';
import { LOCKED_SETTINGS } from './actor.ts';

describe('LOCKED_SETTINGS', () => {
  it('refuses every code kind instead of inheriting the event or org set', () => {
    const scanner = LOCKED_SETTINGS.checkIn?.acceptedCodes;
    expect(scanner).toEqual([]);
    expect(acceptedCodesFor({ event: ['live', 'typed'], scanner }).kinds).toEqual([]);
    expect(acceptedCodesFor({ scanner }).kinds).toEqual([]);
  });
});
