import type { FormKind } from '../../../pass-forms/index.ts';

export const ACCEPTED_COPY = {
  stack: 'Accepted passes',
  thisPass: 'This pass',
  close: 'Close',
  previous: 'Previous pass',
  next: 'Next pass',
  forms: 'Form',
  loading: 'Accepted passes · loading',
  failed: 'Accepted passes · not loaded',
  count: (n: number) => `Accepted passes · ${n}`,
  position: (i: number, n: number) => `${i} of ${n}`,
  formLabel: {
    wallet: 'Wallet',
    email: 'Email',
    page: 'Page',
    card: 'Card',
    paper: 'Paper',
  } satisfies Record<FormKind, string>,
  formTitle: {
    wallet: 'In the wallet',
    email: 'In the email',
    page: 'On the pass page',
    card: 'Printed card',
    paper: 'Paper',
  } satisfies Record<FormKind, string>,
} as const;
