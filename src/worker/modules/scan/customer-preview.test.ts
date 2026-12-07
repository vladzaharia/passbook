import { describe, expect, it } from 'vitest';
import { ScanCustomerViewSchema } from '../../../shared/contracts/scan-customer.ts';
import {
  CUSTOMER_PREVIEW_STATES,
  ScreenPreviewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { customerScreenPreview } from './customer-preview.ts';

const req = (state: (typeof CUSTOMER_PREVIEW_STATES)[number], groups = {}, partial?: true) => ({
  scope: { orgId: 'o1', timeZone: 'America/Los_Angeles' },
  kind: 'customer' as const,
  at: { level: 'org' as const },
  draft: { groups },
  sample: { state, ...(partial ? { partial } : {}) },
});

describe('customerScreenPreview', () => {
  it.each(CUSTOMER_PREVIEW_STATES)('%s is a valid guest view built from the sample', (state) => {
    const out = customerScreenPreview(req(state) as never);
    expect(ScreenPreviewSchema.safeParse(out).success).toBe(true);
    if (out.kind !== 'customer') throw new Error('customer');
    expect(ScanCustomerViewSchema.safeParse(out.view).success).toBe(true);
    expect(
      out.view.greet === null || out.view.greet === 'Hi, Priya' || out.view.greet === 'Bye, Priya',
    ).toBe(true);
  });

  it('applies the draft words to the verdict', () => {
    const out = customerScreenPreview(
      req('in', { words: { in: { word: 'Welcome in' } } }) as never,
    );
    if (out.kind !== 'customer') throw new Error('customer');
    expect(out.view.band.headline).toBe('Welcome in');
  });

  it('reads a stored bare-string word as well', () => {
    const out = customerScreenPreview(req('in', { words: { in: 'Come on in' } }) as never);
    if (out.kind !== 'customer') throw new Error('customer');
    expect(out.view.band.headline).toBe('Come on in');
  });

  it('keeps the partial flag off hold and desk', () => {
    for (const state of ['hold', 'desk'] as const) {
      const out = customerScreenPreview(req(state, {}, true) as never);
      if (out.kind !== 'customer') throw new Error('customer');
      expect(out.view.partial).toBeUndefined();
    }
  });
});
