import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { PERSONA_IDS, PERSONAS } from '../../../shared/staff-training/personas.ts';
import { pdfText } from './pdf-read.ts';
import { roundRows } from './staff-kit-fb-rows.ts';
import { renderPracticePack } from './staff-kit-practice.ts';
import { practiceInput } from './staff-kit-practice-fixtures.ts';
import {
  DAMAGED,
  personaCode,
  personaKey,
  personaName,
  roundsOn,
} from './staff-kit-practice-rounds.ts';

describe('practice personas on paper', () => {
  it('have a real name, and a key only with a code of their own', () => {
    for (const id of PERSONA_IDS) {
      expect(personaName(id)).not.toBe(id);
      expect(personaName(id)).not.toMatch(/Practice$/);
      if (PERSONAS[id].label) expect(personaKey(id)).toBe(PERSONAS[id].label);
      else expect(() => personaKey(id)).toThrow();
    }
  });

  it('print only codes a step of the round uses', () => {
    for (const load of ['min', 'typical', 'max'] as const) {
      const input = practiceInput(load);
      for (const round of roundsOn(input))
        for (const row of roundRows(input, round))
          for (const code of row.codes) expect(row.keys.map((k) => k.key)).toContain(code.key);
    }
  });

  it('print the damaged code with its pass code to type', () => {
    const input = practiceInput();
    const code = personaCode(input, DAMAGED);
    expect(code?.caption).toBe(input.codes.byPersona[DAMAGED]);
  });

  it('label codes without "Practice"', async () => {
    const text = await pdfText(
      await renderPracticePack(env.ASSETS, practiceInput('max'), { greyscale: false }),
    );
    expect(text).not.toMatch(/P\d+ · \S+ Practice/);
    expect(text).toContain('Not a pass');
  });
});
