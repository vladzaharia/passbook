import { describe, expect, it } from 'vitest';
import {
  PRACTICE_CHAPTER_IDS,
  PRACTICE_STEP_IDS,
  TRAINING_MODULE_IDS,
  TRAINING_PRESET_IDS,
  TrainingSetupSchema,
} from '../contracts/scan-practice.ts';
import { SCAN_OCCUPANCY_COPY, SCAN_REASON_COPY } from '../copy/scan.ts';
import { MODULE_BY_ID, MODULES } from './modules.ts';
import { PERSONA_IDS, PERSONAS } from './personas.ts';
import { PRESET_BY_ID, TRAINING_PRESETS } from './presets.ts';
import { ALL_STEPS, MODULE_STEPS, ROUNDS, SCANNER_ROUND_MAX, scannerRoundSteps } from './rounds.ts';
import type { VerdictRef } from './rule.ts';
import { RULE } from './rule.ts';
import { ALL_TRAINING_ICONS, POCKET_ROWS, ROLE_CARD_ROW_ICONS } from './situations.ts';

const reasonKnown = (k: string) => k in SCAN_REASON_COPY || k in SCAN_OCCUPANCY_COPY;

describe('modules', () => {
  it('lists every module id once', () => {
    expect(MODULES.map((m) => m.id).sort()).toEqual([...TRAINING_MODULE_IDS].sort());
  });

  it('teaches only reasons the app copy has', () => {
    for (const m of MODULES)
      for (const r of m.reasons) expect(reasonKnown(r), `${m.id}: ${r}`).toBe(true);
  });

  it('points at steps, chapters, rows and icons that exist', () => {
    for (const m of MODULES) {
      if (m.roundStep) expect(PRACTICE_STEP_IDS).toContain(m.roundStep);
      if (m.chapter) expect(PRACTICE_CHAPTER_IDS).toContain(m.chapter);
      if (m.pocketRow) expect(POCKET_ROWS[m.pocketRow].module).toBe(m.id);
      if (m.guideIcon) expect(ALL_TRAINING_ICONS).toContain(m.guideIcon);
    }
  });

  it('keeps the round step of a module in the module step table', () => {
    for (const [id, s] of Object.entries(MODULE_STEPS)) {
      expect(MODULE_BY_ID[id as keyof typeof MODULE_BY_ID].roundStep).toBe(s?.id);
    }
  });
});

describe('presets', () => {
  it('has every preset id once, with known modules', () => {
    expect(TRAINING_PRESETS.map((p) => p.id).sort()).toEqual([...TRAINING_PRESET_IDS].sort());
    for (const p of TRAINING_PRESETS) {
      for (const m of p.modules) expect(MODULE_BY_ID[m], `${p.id}: ${m}`).toBeDefined();
    }
  });

  it('maps every pocket card row to a module or core, with six rows', () => {
    for (const p of TRAINING_PRESETS) {
      expect(p.pocketRows).toHaveLength(6);
      for (const r of p.pocketRows) {
        const row = POCKET_ROWS[r];
        expect(row, `${p.id}: ${r}`).toBeDefined();
        if (row.module !== 'core') expect(MODULE_BY_ID[row.module]).toBeDefined();
      }
    }
  });

  it('draws marker icons from the set', () => {
    for (const p of TRAINING_PRESETS) if (p.marker) expect(ALL_TRAINING_ICONS).toContain(p.marker);
  });

  it('gives Custom no marker and no modules', () => {
    expect(PRESET_BY_ID.custom.marker).toBeNull();
    expect(PRESET_BY_ID.custom.modules).toEqual([]);
  });
});

function checkVerdict(v: VerdictRef | null, where: string) {
  if (v && 'reason' in v) expect(reasonKnown(v.reason), `${where}: ${v.reason}`).toBe(true);
}

describe('personas and rounds', () => {
  it('gives every persona a known verdict reason', () => {
    for (const id of PERSONA_IDS) checkVerdict(PERSONAS[id].verdict, id);
  });

  it('only scans practice passes from the persona bible', () => {
    for (const s of ALL_STEPS) {
      for (const p of s.passes) expect(PERSONAS[p], `${s.id}: ${p}`).toBeDefined();
      checkVerdict(s.verdict, s.id);
      expect(ALL_TRAINING_ICONS, s.id).toContain(s.icon);
    }
  });

  it('has a round step for every step id', () => {
    expect(ALL_STEPS.map((s) => s.id).sort()).toEqual([...PRACTICE_STEP_IDS].sort());
  });

  it('sizes the rounds as specced', () => {
    expect(ROUNDS.scanner).toHaveLength(11);
    expect(ROUNDS.desk).toHaveLength(8);
    expect(ROUNDS.approval).toHaveLength(5);
    expect(ROUNDS.kiosk).toHaveLength(7);
  });

  it('caps the Scanner round at 13 and drops the manager step when approval is off', () => {
    const all = scannerRoundSteps(MODULES.map((m) => m.id));
    expect(all.length).toBe(SCANNER_ROUND_MAX);
    const off = scannerRoundSteps(['groups']);
    expect(off.map((s) => s.id)).not.toContain('scanner.manager');
    expect(off).toHaveLength(11);
    const modIdx = off.findIndex((s) => s.id === 'scanner.m_groups');
    expect(modIdx).toBe(6);
  });

  it('draws the rule from the four verdict icons', () => {
    expect(RULE.map((r) => r.id)).toEqual(['in', 'decide', 'no', 'hold']);
    for (const r of RULE) expect(ALL_TRAINING_ICONS).toContain(r.icon);
    for (const i of Object.values(ROLE_CARD_ROW_ICONS)) expect(ALL_TRAINING_ICONS).toContain(i);
  });
});

describe('setup contract', () => {
  it('parses a minimal setup', () => {
    const r = TrainingSetupSchema.safeParse({
      roles: ['scanner'],
      preset: 'gym',
      modulesOn: [],
      modulesOff: [],
      houseRules: [],
      contacts: [],
      replacedRows: [],
      requirePractice: 'offer',
    });
    expect(r.success).toBe(true);
  });
});
