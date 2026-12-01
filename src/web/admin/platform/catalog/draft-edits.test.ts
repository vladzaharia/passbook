import { describe, expect, it } from 'vitest';
import {
  cellId,
  discardEdits,
  editCount,
  NO_EDITS,
  placeViolations,
  revertEdit,
  reviewItems,
  setEdit,
  toPatch,
} from './draft-edits.ts';
import { draftOf } from './fixtures.ts';
import { buildMatrix } from './matrix-model.ts';

describe('edit set', () => {
  it('sets, replaces, reverts and discards', () => {
    let e = setEdit(NO_EDITS, 'starter', 'templates', 12);
    e = setEdit(e, 'starter', 'templates', 14);
    e = setEdit(e, 'trial', 'domains', null);
    expect(editCount(e)).toBe(2);
    expect(e.starter?.templates).toBe(14);
    e = revertEdit(e, 'starter', 'templates');
    expect(e).toEqual({ trial: { domains: null } });
    expect(editCount(discardEdits())).toBe(0);
  });

  it('does not mutate and treats a value equal to the stored one as no edit', () => {
    const a = setEdit(NO_EDITS, 'starter', 'templates', 12);
    const b = setEdit(a, 'starter', 'templates', 10, 10);
    expect(a.starter?.templates).toBe(12);
    expect(b).toEqual({});
    expect(setEdit(NO_EDITS, 'trial', 'domains', null, undefined)).toEqual({
      trial: { domains: null },
    });
  });

  it('converts to the PATCH body: planValues by plan and key, null removes', () => {
    expect(toPatch(NO_EDITS)).toBeUndefined();
    const e = setEdit(setEdit(NO_EDITS, 'starter', 'templates', null), 'trial', 'domains', null);
    expect(toPatch(e)).toEqual({
      planValues: { starter: { templates: null }, trial: { domains: null } },
    });
  });
});

describe('violations and review', () => {
  const m = buildMatrix({
    draft: draftOf(),
    base: draftOf(),
    edits: { starter: { templates: 12 } },
  });

  it('puts a violation on its cell when the message names one, else lists it', () => {
    const issues = placeViolations(
      [
        {
          rule: 'packs-on-paid-plans',
          severity: 'error',
          message: 'starter has no pack for templates',
        },
        {
          rule: 'features-add-up',
          severity: 'error',
          message: 'Templates: standard gives less than starter',
        },
        {
          rule: 'features-add-up',
          severity: 'error',
          message: 'Pricing blurb: standard gives less than starter',
        },
        {
          rule: 'annual-ten-times',
          severity: 'warning',
          message: 'starter annual is not 10 times monthly',
        },
      ],
      m,
    );
    expect(issues.cells.get(cellId('starter', 'templates'))).toEqual([
      { severity: 'error', message: 'starter has no pack for templates' },
    ]);
    expect(issues.cells.get(cellId('standard', 'templates'))?.[0]?.severity).toBe('error');
    expect(issues.unplaced.map((v) => v.severity)).toEqual(['error', 'warning']);
  });

  it('lists pending changes as plan, feature, from to', () => {
    expect(reviewItems(m)).toEqual([
      {
        plan: 'starter',
        planName: 'Admit One',
        key: 'templates',
        label: expect.any(String),
        from: '10',
        to: '12',
      },
    ]);
  });
});
