import { describe, expect, it } from 'vitest';
import { PAPER_SIZES, PAPER_SPECS, stockOf } from '../../passkit/template/paper-sizes.ts';
import { CHANNEL_LABEL, channelLabelFor } from './channels.ts';
import { PRINT_ANY, printLabel, printLabelOf, STOCK_LABEL } from './print-stock.ts';

describe('print stock words', () => {
  it('derives stock from the size table: card layouts are card, the rest paper', () => {
    for (const size of PAPER_SIZES) {
      expect(stockOf(size)).toBe(PAPER_SPECS[size].layout === 'card' ? 'card' : 'paper');
    }
    expect(PAPER_SIZES.filter((s) => stockOf(s) === 'card')).toEqual(['cr80', 'cr80p']);
  });

  it('labels a size by its stock', () => {
    expect(printLabel('cr80')).toBe('Card');
    expect(printLabel('cr80p')).toBe('Card');
    expect(printLabel('a4')).toBe('Paper');
    expect(printLabel('stub')).toBe('Paper');
    expect(STOCK_LABEL).toEqual({ paper: 'Paper', card: 'Card' });
  });

  it('reads Paper and card where no size is in context', () => {
    expect(PRINT_ANY).toBe('Paper and card');
    expect(printLabel()).toBe(PRINT_ANY);
    expect(printLabelOf([])).toBe(PRINT_ANY);
  });

  it('labels a set by its one stock, or both', () => {
    expect(printLabelOf(['cr80', 'cr80p'])).toBe('Card');
    expect(printLabelOf(['a4', 'letter', 'stub'])).toBe('Paper');
    expect(printLabelOf(['a4', 'cr80'])).toBe(PRINT_ANY);
  });

  it('channelLabelFor changes only the paper channel', () => {
    expect(CHANNEL_LABEL.paper).toBe(PRINT_ANY);
    expect(channelLabelFor('paper', 'cr80')).toBe('Card');
    expect(channelLabelFor('paper', 'a4')).toBe('Paper');
    expect(channelLabelFor('paper')).toBe(PRINT_ANY);
    expect(channelLabelFor('apple', 'cr80')).toBe('Apple Wallet');
  });
});
