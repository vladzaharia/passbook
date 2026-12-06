import { describe, expect, it } from 'vitest';
import { DEMO_PRINT_CODE } from '../print-code.ts';
import { DEMO_QUAD_CODE } from '../quad-code.ts';
import { groupPrintCode, PRINT_COPY, quadCodeRows, spellQuad } from './print.ts';

describe('groupPrintCode', () => {
  it('groups the print code into eight groups of 4', () => {
    expect(groupPrintCode(DEMO_PRINT_CODE)).toBe('H6K3 4V5J W3T8 34MM 494V M3W5 9W3W WK9J');
  });

  it('sets the QuadCode as two groups on one row or one group per row', () => {
    expect(quadCodeRows(DEMO_QUAD_CODE, 2)).toEqual(['H6K3 4V5J']);
    expect(quadCodeRows(DEMO_QUAD_CODE, 1)).toEqual(['H6K3', '4V5J']);
  });

  it('spells characters singly and the groups as phrases', () => {
    expect(spellQuad(DEMO_QUAD_CODE)).toBe('H 6 K 3, 4 V 5 J');
  });
});

describe('bulk ready line', () => {
  it('counts every skipped pass and says when names were replaced', () => {
    expect(PRINT_COPY.bulkReady('3 tickets', false, 0)).toBe('3 tickets ready');
    expect(PRINT_COPY.bulkReady('3 tickets', false, 2)).toBe('3 tickets ready, 2 skipped');
    expect(PRINT_COPY.bulkReady('3 tickets', true, 1)).toBe(
      '3 tickets ready, 1 skipped. Some names could not be shown.',
    );
  });

  it('says why passes were skipped', () => {
    expect(PRINT_COPY.bulkPreparing('1 ticket', 4, 'Paper is off for Day pass')).toBe(
      'Preparing 1 ticket. 4 skipped: Paper is off for Day pass.',
    );
    expect(PRINT_COPY.bulkReady('1 ticket', false, 4, 'Paper is off for Day pass')).toBe(
      '1 ticket ready, 4 skipped: Paper is off for Day pass',
    );
  });
});
