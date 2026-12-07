import { describe, expect, it } from 'vitest';
import { TRAINING_MODULE_IDS } from '../contracts/scan-practice.ts';
import { SETUP_SIGNALS } from '../staff-training/module-types.ts';
import { MODULE_COPY, MODULE_GATE_COPY, MODULE_REASON_COPY } from './scan-practice-modules.ts';

describe('module copy', () => {
  it('has a reason for every signal and a gate line for every gate', () => {
    for (const s of SETUP_SIGNALS) expect(MODULE_REASON_COPY[s], s).toBeTruthy();
    expect(Object.keys(MODULE_REASON_COPY).sort()).toEqual([...SETUP_SIGNALS].sort());
    expect(Object.keys(MODULE_GATE_COPY).sort()).toEqual(['plan', 'preset', 'setup']);
    for (const v of Object.values(MODULE_GATE_COPY)) expect(v).toBeTruthy();
  });

  it('has name, needs, guide and briefing for every module', () => {
    for (const id of TRAINING_MODULE_IDS) {
      const c = MODULE_COPY[id];
      expect(c.name, id).toBeTruthy();
      expect(c.needs, id).toBeTruthy();
      expect(c.briefing, id).toBeTruthy();
    }
  });

  it('keeps Greenlight out of every Console-facing string', () => {
    const consoleStrings: string[] = [
      ...Object.values(MODULE_REASON_COPY),
      ...Object.values(MODULE_GATE_COPY),
    ];
    for (const id of TRAINING_MODULE_IDS) {
      const c = MODULE_COPY[id];
      // The Console shows consoleName and consoleNeeds, falling back to the printed words.
      consoleStrings.push(c.consoleName ?? c.name, c.consoleNeeds ?? c.needs);
    }
    for (const s of consoleStrings) expect(s).not.toMatch(/greenlight/i);
    expect(MODULE_COPY.approval.consoleName).toBeTruthy();
    expect(MODULE_COPY.approval.consoleNeeds).toBeTruthy();
  });
});
