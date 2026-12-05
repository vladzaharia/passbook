import { describe, expect, it } from 'vitest';
import { PAPER_SPECS } from '../../passkit/template/paper.ts';
import {
  BACK_TEXT,
  backText,
  capLines,
  creditMm,
  FOOT_TEXT,
  footPlan,
  helpLines,
  metaOptions,
  regularMm,
} from './badge-back.ts';
import { badgeLayout } from './badge-layout.ts';

const STAMP = 'Print 1 · Issued 19 Nov 2026, 2:02 pm PST';

describe('metaOptions', () => {
  it('drops the time, then the year, then keeps the print number', () => {
    expect(metaOptions(STAMP)).toEqual([
      STAMP,
      'Print 1 · Issued 19 Nov 2026',
      'Print 1 · Issued 19 Nov',
      'Print 1',
    ]);
  });
  it('lists a stamp without a comma once per distinct form', () => {
    expect(metaOptions('Print 2 · Issued 19 Nov 2026')).toEqual([
      'Print 2 · Issued 19 Nov 2026',
      'Print 2 · Issued 19 Nov',
      'Print 2',
    ]);
  });
  it('lists a stamp without a year once per distinct form', () => {
    expect(metaOptions('Print 2 · Issued 19 Nov')).toEqual(['Print 2 · Issued 19 Nov', 'Print 2']);
  });
  it('has the print number alone as its only form', () => {
    expect(metaOptions('Print 1')).toEqual(['Print 1']);
  });
});

describe('footPlan', () => {
  it('keeps the whole line and credit when they fit', () => {
    const w = regularMm(STAMP, FOOT_TEXT) + 2 + creditMm('full', FOOT_TEXT) + 0.1;
    expect(footPlan(STAMP, 'full', w)).toEqual({ meta: STAMP, mark: 'full' });
  });
  it('shrinks the credit to the mark first, then shortens the line', () => {
    const w = regularMm(STAMP, FOOT_TEXT) + 2 + creditMm('small', FOOT_TEXT) + 0.1;
    expect(footPlan(STAMP, 'full', w)).toEqual({ meta: STAMP, mark: 'small' });
    const narrow =
      regularMm('Print 1 · Issued 19 Nov', FOOT_TEXT) + 2 + creditMm('small', FOOT_TEXT);
    expect(footPlan(STAMP, 'full', narrow + 0.05)).toEqual({
      meta: 'Print 1 · Issued 19 Nov',
      mark: 'small',
    });
  });
  it('falls back to the print number when nothing longer fits', () => {
    expect(footPlan(STAMP, 'full', 1)).toEqual({ meta: 'Print 1', mark: 'small' });
  });
  it('never draws a credit at none', () => {
    expect(footPlan(STAMP, 'none', 1)).toEqual({ meta: STAMP, mark: 'none' });
  });
});

describe('helpLines', () => {
  const w = 30;
  it('joins two items on one line when they fit', () => {
    expect(helpLines(['a@b.nz', '555 0123'], w, 4)).toEqual(['a@b.nz · 555 0123']);
  });
  it('splits them one per line when they do not', () => {
    const long = ['support@harbourlights-festival.example.nz', '+64 4 555 0123'];
    const lines = helpLines(long, w, 4);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.at(-1)).toBe('+64 4 555 0123');
  });
  it('stops at the line limit and says nothing when there are no items', () => {
    const long = ['one two three four five six seven eight', 'nine ten eleven twelve thirteen'];
    expect(helpLines(long, w, 2)).toHaveLength(2);
    expect(helpLines([], w, 2)).toEqual([]);
  });
});

describe('capLines', () => {
  it('ends the last line with an ellipsis when the text is longer than the limit', () => {
    const lines = capLines('word '.repeat(60), 30, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2]?.endsWith('…')).toBe(true);
    for (const l of lines) expect(regularMm(l, BACK_TEXT)).toBeLessThanOrEqual(30.01);
  });
});

describe('backText', () => {
  const content = { noun: 'ticket', once: false, help: ['a@b.nz'] };
  it.each(['cr80', 'cr80p'] as const)('fits the note box on %s', (size) => {
    const spec = PAPER_SPECS[size];
    const L = badgeLayout(spec.widthMm, spec.heightMm);
    const t = backText(content, STAMP, 'full', L);
    expect(t.sentence.length).toBeLessThanOrEqual(L.sentenceLines);
    expect(t.help.length).toBeLessThanOrEqual(L.helpLines);
    const row = regularMm(t.meta, FOOT_TEXT) + 2 + creditMm(t.mark, FOOT_TEXT);
    expect(row).toBeLessThanOrEqual(L.note.w + 0.01);
  });
});
