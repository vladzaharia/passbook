import { type PaperSize, stockOf } from '../../passkit/template/paper-sizes.ts';

export const STOCK_LABEL = { paper: 'Paper', card: 'Card' } as const;

/** Where no single size is in context. */
export const PRINT_ANY = 'Paper and card';

/** A size gives its stock's word; none gives `PRINT_ANY`. */
export const printLabel = (size?: PaperSize): string =>
  size ? STOCK_LABEL[stockOf(size)] : PRINT_ANY;

/** One stock gives its word; mixed or empty gives `PRINT_ANY`. */
export const printLabelOf = (sizes: readonly PaperSize[]): string => {
  const stocks = new Set(sizes.map(stockOf));
  const [only] = [...stocks];
  return stocks.size === 1 && only ? STOCK_LABEL[only] : PRINT_ANY;
};
