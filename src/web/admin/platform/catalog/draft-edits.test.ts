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
import { buildMatrix, REMOVE } from './matrix-model.ts';

describe('edit set', () => {
  it('sets, replaces, reverts and discards', () => {
    let e = setEdit(NO_EDITS, 'starter', 'templates', 12);
    e = setEdit(e, 'starter', 'templates', 14);
    e = setEdit(e, 'trial', 'domains', 2);
    expect(editCount(e)).toBe(2);
    expect(e.starter?.templates).toBe(14);
    e = revertEdit(e, 'starter', 'templates');
    expect(e).toEqual({ trial: { domains: 2 } });
    expect(editCount(discardEdits())).toBe(0);
  });

  it('does not mutate and treats a value equal to the stored one as no edit', () => {
    const a = setEdit(NO_EDITS, 'starter', 'templates', 12);
    const b = setEdit(a, 'starter', 'templates', 10, 10);
    expect(a.starter?.templates).toBe(12);
    expect(b).toEqual({});
    expect(setEdit(NO_EDITS, 'trial', 'domains', 2, undefined)).toEqual({
      trial: { domains: 2 },
    });
    // The stored value is "No limit" (null): a number is an edit, and so is leaving it alone not.
    expect(setEdit(NO_EDITS, 'standard', 'templates', 5, null)).toEqual({
      standard: { templates: 5 },
    });
  });

  it('converts to the PATCH body by plan and key, one entry per kind of value', () => {
    expect(toPatch(NO_EDITS)).toBeUndefined();
    let e = setEdit(NO_EDITS, 'starter', 'templates', 20);
    e = setEdit(e, 'starter', 'wallet.google', 1);
    e = setEdit(e, 'starter', 'brand.mark', 'full');
    e = setEdit(e, 'trial', 'connectors', ['csv-url', 'file-upload']);
    expect(toPatch(e)).toEqual({
      planValues: {
        starter: { templates: 20, 'wallet.google': 1, 'brand.mark': 'full' },
        trial: { connectors: ['csv-url', 'file-upload'] },
      },
    });
  });

  it('sends No limit as null in planValues', () => {
    const e = setEdit(NO_EDITS, 'starter', 'templates', null);
    expect(toPatch(e)).toEqual({ planValues: { starter: { templates: null } } });
  });

  it('sends a removal in removeValues, never as null', () => {
    const removed = { starter: { templates: REMOVE } };
    expect(toPatch(removed)).toEqual({ removeValues: { starter: ['templates'] } });
  });

  it('splits a mix of sets, No limit and removals', () => {
    expect(
      toPatch({
        starter: { templates: null, domains: REMOVE, 'brand.mark': 'full' },
        trial: { domains: REMOVE, templates: 4 },
      }),
    ).toEqual({
      planValues: {
        starter: { templates: null, 'brand.mark': 'full' },
        trial: { templates: 4 },
      },
      removeValues: { starter: ['domains'], trial: ['domains'] },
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
