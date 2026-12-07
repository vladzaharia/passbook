import { PRINT_STOCK } from '../../../shared/copy/print-stock.ts';
import type { FormKind } from '../../pass-forms/index.ts';

/** Words for Accepted passes on every staff surface (staff-training spec 3.8). */
export const ACCEPTED_COPY = {
  title: 'Accepted passes',
  thisPass: 'This pass',
  prev: 'Previous pass',
  next: 'Next pass',
  forms: 'Form',
  loading: 'Accepted passes · loading',
  failed: 'Accepted passes · not loaded',
  retry: 'Try again',
  close: 'Close',
  count: (n: number) => `Accepted passes · ${n}`,
  position: (i: number, n: number) => `${i} of ${n}`,
  formTitle: {
    wallet: 'In the wallet',
    email: 'In the email',
    page: 'On the pass page',
    card: PRINT_STOCK.card,
    paper: PRINT_STOCK.paper,
  } satisfies Record<FormKind, string>,
} as const;
