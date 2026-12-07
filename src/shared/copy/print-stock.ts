import { PAPER_SIZES, type PaperSize, stockOf } from '../../passkit/template/paper-sizes.ts';

/** Size picker options, under a PassPrint heading. */
export const STOCK_LABEL = { paper: 'Paper', card: 'Card' } as const;

/** The brand with its size, where the size matters. */
export const PRINT_STOCK = { paper: 'PassPrint · Paper', card: 'PassPrint · Card' } as const;

/** Where no single size is in context. */
export const PRINT_ANY = 'PassPrint';

export const known = (size?: string): size is PaperSize => PAPER_SIZES.some((s) => s === size);

/** A size gives the brand and its stock; none, or an unknown one, gives `PRINT_ANY`. */
export const printLabel = (size?: string): string =>
  known(size) ? PRINT_STOCK[stockOf(size)] : PRINT_ANY;

/** One stock gives the brand and its word; mixed or empty gives `PRINT_ANY`. */
export const printLabelOf = (sizes: readonly PaperSize[]): string => {
  const stocks = new Set(sizes.map(stockOf));
  const [only] = [...stocks];
  return stocks.size === 1 && only ? PRINT_STOCK[only] : PRINT_ANY;
};

/** Words of the print customiser that no other copy file holds. */
export const PRINT_STOCK_COPY = {
  colour: 'Colour',
  mono: 'Mono',
  barcode: 'Barcode',
  holders: 'Holders can print',
  fields: 'Fields',
  fieldsHint: 'seat, section',
  terms: 'Terms',
  sceneFailed: 'The preview could not be drawn.',
} as const;
