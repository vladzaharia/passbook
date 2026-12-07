import { describe, expect, it } from 'vitest';
import {
  ScanChipReadSchema,
  ScanChipSchema,
  ScanDisplayPanelReadSchema,
  ScanDisplayPanelSchema,
  ScanDisplayReadSchema,
  ScanDisplaySchema,
} from '../../../shared/contracts/scan-display.ts';
import { customerScope, renderCustomerView } from './customer.ts';
import { readScanDisplay } from './read.ts';
import type { ScanDisplayDoc } from './schema.ts';
import { FORMAT, manifestOf, NOW, renderDoc, scopeOf } from './test-kit.ts';
import { scanDisplayIssues } from './validate.ts';

const chip = { id: 'c_plan', text: 'Gold', tone: 'gold', icon: null };
const note = { type: 'note', id: 'n', text: 'Hi', tone: 'info', icon: null };
const panel = { id: 'p', kind: 'note', title: null, icon: null, tone: null, rows: [note] };
const keys = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keys)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)])
      : [];

describe('rendered chip and panel on the write side', () => {
  it('refuses an unknown key in a chip, a panel and its rows', () => {
    expect(ScanChipSchema.safeParse({ ...chip, extra: 1 }).success).toBe(false);
    expect(ScanDisplayPanelSchema.safeParse({ ...panel, extra: 1 }).success).toBe(false);
    expect(
      ScanDisplayPanelSchema.safeParse({ ...panel, rows: [{ ...note, extra: 1 }] }).success,
    ).toBe(false);
    expect(ScanChipSchema.safeParse(chip).success).toBe(true);
    expect(ScanDisplayPanelSchema.safeParse(panel).success).toBe(true);
  });
});

describe('rendered chip and panel on the read side', () => {
  it('strips an unknown key and never rejects it', () => {
    const chipRead = ScanChipReadSchema.parse({ ...chip, extra: 1 });
    expect(chipRead).toEqual(chip);
    const panelRead = ScanDisplayPanelReadSchema.parse({
      ...panel,
      extra: 1,
      rows: [{ ...note, x: 1 }],
    });
    expect(panelRead).toEqual(panel);
    const display = {
      v: 1,
      screen: 'ok',
      templateVersion: 'v1',
      variant: null,
      identity: { holder: 'Anna', initials: 'A', photo: null },
      header: {
        icon: null,
        title: null,
        titleLines: 1,
        meta: null,
        chips: [{ ...chip, extra: 1 }],
      },
      panels: [{ ...panel, extra: 1 }],
      notes: { staff: null, refused: null },
    };
    expect(ScanDisplaySchema.safeParse(display).success).toBe(false);
    const read = ScanDisplayReadSchema.parse(display);
    expect(keys(read)).not.toContain('extra');
  });
});

describe('authored document with an unknown nested key', () => {
  const dirty = {
    v: 1,
    header: { chips: [{ id: 'c_plan', text: 'Gold', tone: 'gold', stray: 1 }] },
    panels: [
      {
        id: 'p',
        stray: 1,
        rows: [{ id: 'f', type: 'field', label: 'Plan', value: 'x', stray: 1 }],
      },
    ],
  };

  it('is refused on write', () => {
    const issues = scanDisplayIssues(manifestOf({}, undefined, dirty as unknown as ScanDisplayDoc));
    expect(issues.some((i) => i.severity === 'error')).toBe(true);
  });

  it('is stripped on read', () => {
    const doc = readScanDisplay(dirty);
    expect(doc).toBeDefined();
    expect(keys(doc)).not.toContain('stray');
    expect(doc?.header.chips?.[0]?.text).toBe('Gold');
  });

  it('never reaches the render or the customer view', () => {
    const doc = readScanDisplay({
      ...dirty,
      customer: { chips: ['c_plan'], panel: 'p' },
    }) as ScanDisplayDoc;
    expect(keys(renderDoc(doc))).not.toContain('stray');
    const view = renderCustomerView(doc, customerScope(scopeOf(), undefined), {
      screen: 'ready',
      ref: 'r',
      at: NOW,
      where: 'Door',
      test: false,
      ...FORMAT,
    });
    expect(keys(view)).not.toContain('stray');
    expect(view.chips.map((c) => c.id)).toEqual(['c_plan']);
  });

  it('a document that no longer fits is no document', () => {
    expect(readScanDisplay({ v: 2 })).toBeUndefined();
    expect(readScanDisplay(undefined)).toBeUndefined();
  });
});
