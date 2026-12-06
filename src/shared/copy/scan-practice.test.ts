import { describe, expect, it } from 'vitest';
import {
  PRACTICE_STEP_IDS,
  TRAINING_MODULE_IDS,
  TRAINING_PRESET_IDS,
} from '../contracts/scan-practice.ts';
import { ALL_STEPS } from '../staff-training/rounds.ts';
import { BRIEFING_IDS, POCKET_ROW_IDS, ROLE_CARD_ROW_IDS } from '../staff-training/situations.ts';
import { SCAN_COPY } from './scan.ts';
import {
  BRIEFING_COPY,
  BRIEFING_SCRIPT,
  BUTTON_COPY,
  COACH_COPY,
  DECIDER_COPY,
  GUEST_SENTENCES,
  GUIDE_SITUATION_COPY,
  KIT_COPY,
  MODULE_COPY,
  OTHER_STEP_COPY,
  PERSONA_COPY,
  POCKET_ROW_COPY,
  PRESET_COPY,
  ROLE_CARD_COPY,
  ROLE_RULE_COPY,
  RULE_COPY,
  RULE_READ_LINE,
  SCANNER_STEP_COPY,
  SCANNER_STEP_VARIANTS,
} from './scan-practice.ts';

const everything = {
  RULE_COPY,
  RULE_READ_LINE,
  BUTTON_COPY,
  GUEST_SENTENCES,
  COACH_COPY,
  KIT_COPY,
  MODULE_COPY,
  PRESET_COPY,
  BRIEFING_COPY,
  POCKET_ROW_COPY,
  ROLE_CARD_COPY,
  ROLE_RULE_COPY,
  GUIDE_SITUATION_COPY,
  DECIDER_COPY,
  PERSONA_COPY,
  BRIEFING_SCRIPT,
  SCANNER_STEP_COPY,
  SCANNER_STEP_VARIANTS,
  OTHER_STEP_COPY,
};

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (v && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}

describe('staff training copy', () => {
  it('has no exclamation marks and never uses the old identity service name', () => {
    for (const s of strings(everything)) {
      expect(s, s).not.toContain('!');
      expect(s, s).not.toMatch(/pocket id/i);
    }
  });

  it('covers every step, module, preset, row and briefing id', () => {
    const steps = { ...SCANNER_STEP_COPY, ...OTHER_STEP_COPY } as Record<string, unknown>;
    for (const id of PRACTICE_STEP_IDS) expect(steps[id], id).toBeDefined();
    for (const s of ALL_STEPS) expect(steps[s.id], s.id).toBeDefined();
    for (const id of TRAINING_MODULE_IDS) expect(MODULE_COPY[id].name, id).toBeTruthy();
    for (const id of TRAINING_PRESET_IDS) expect(PRESET_COPY[id].name, id).toBeTruthy();
    for (const id of POCKET_ROW_IDS) expect(POCKET_ROW_COPY[id].title, id).toBeTruthy();
    for (const id of BRIEFING_IDS) expect(BRIEFING_COPY[id], id).toBeTruthy();
    for (const ids of Object.values(ROLE_CARD_ROW_IDS)) {
      for (const id of ids)
        expect(ROLE_CARD_COPY[id as keyof typeof ROLE_CARD_COPY], id).toBeDefined();
    }
  });

  it('keeps the exact rule and the required lines', () => {
    expect(RULE_COPY.in.action).toBe('Let them in.');
    expect(RULE_COPY.no.action).toBe('No entry. Not even a manager.');
    expect(COACH_COPY.practiceFirst).toBe('Practice first. Ask a manager for a test scanner.');
    expect(RULE_READ_LINE).toBe('Read the second line. It tells you what to do.');
  });

  it('names the real scanner approval buttons and Greenlight wording', () => {
    expect(OTHER_STEP_COPY['approval.ask'].instruction).toContain(
      `Tap ${SCAN_COPY.actions.askManager}.`,
    );
    expect(OTHER_STEP_COPY['approval.pin'].instruction).toContain(
      `Tap ${SCAN_COPY.actions.managerPin}.`,
    );
    expect(SCANNER_STEP_COPY['scanner.manager'].instruction).toContain(
      SCAN_COPY.actions.askManager,
    );
    expect(POCKET_ROW_COPY.needs_manager.title).toBe('Needs a Greenlight');
    expect(ROLE_CARD_COPY.needs_manager.body).toBe('Get a Greenlight: Ask remotely or Enter PIN.');
    expect(MODULE_COPY.approval.name).toBe('Greenlight');
    expect(MODULE_COPY.approval.needs).toBe('Needs a Greenlight in this session');
  });
});
