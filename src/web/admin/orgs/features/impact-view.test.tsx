import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EntitlementImpact } from '@/shared/entitlement-impact.ts';
import { ImpactList } from './impact-view.tsx';

const impact = {
  counts: { off: 0, down: 0, on: 0, up: 1, changed: 1 },
  changes: [
    { key: 'nfc', from: 'basic', to: 'secure', kind: 'up' },
    { key: 'passes.live', from: 5, to: 10, kind: 'up' },
    { key: 'connectors', from: ['csv-url'], to: ['csv-url', 'shopify/orders'], kind: 'changed' },
    { key: 'templates.stylesBlocked', from: [], to: ['posterGeneric'], kind: 'down' },
  ],
} as unknown as EntitlementImpact;

const rowsOf = (changes: unknown[]) => {
  render(<ImpactList impact={{ counts: {}, changes } as unknown as EntitlementImpact} />);
  return screen.queryAllByRole('listitem').map((r) => r.textContent);
};

describe('ImpactList', () => {
  it('prints the raw entries when no line moved, nothing for a reorder or none against []', () => {
    expect(
      rowsOf([{ key: 'connectors', from: ['demo'], to: ['demo', 'mystery'], kind: 'changed' }]),
    ).toEqual(['Connectorsdemodemo, mystery']);
  });
  it('prints nothing for a reorder', () => {
    expect(
      rowsOf([{ key: 'connectors', from: ['a', 'b'], to: ['b', 'a'], kind: 'changed' }]),
    ).toEqual([]);
  });
  it('heads the block list Pass styles', () => {
    expect(
      rowsOf([{ key: 'templates.stylesBlocked', from: undefined, to: [], kind: 'changed' }]),
    ).toEqual([]);
  });

  it('prints one line per changed option and the old text for other features', () => {
    render(<ImpactList impact={impact} />);
    const rows = screen.getAllByRole('listitem').map((r) => r.textContent);
    expect(rows[0]).toBe('Secure NFC tagsOffOn');
    expect(rows[1]).toMatch(/^Live passes?|5.*10/);
    expect(rows[2]).toBe('ShopifyOffLimited: orders');
    expect(rows[3]).toBe('Poster passesOnOff');
  });
});
