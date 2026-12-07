import { PRINT_STOCK } from '../../shared/copy/print-stock.ts';
import type { FormKind } from './types.ts';

/** Words on the forms for staff training: the markers and each form's caption. */
export const FORMS_COPY = {
  code: 'CODE',
  noCode: 'NO CODE HERE',
  /** What the chips announce. */
  codeLabel: 'Code here',
  noCodeLabel: 'No code here',
  loupe: 'Code, actual size',
  done: 'Done',
  label: {
    wallet: 'Wallet',
    email: 'Email',
    page: 'Pass page',
    card: PRINT_STOCK.card,
    paper: PRINT_STOCK.paper,
  } satisfies Record<FormKind, string>,
  /** What staff do with each form. */
  action: {
    wallet: 'Scan the code on the pass.',
    email: 'Ask them to tap Open your pass.',
    page: 'Scan the code on the page.',
    card: 'Scan the code on the card.',
    paper: 'Scan the code on the paper.',
  } satisfies Record<FormKind, string>,
} as const;
