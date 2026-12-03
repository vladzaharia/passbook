import type { DataRequestKind, DeclineReason } from '../contracts/data-requests.ts';

/** Words on the data request pages: the holder's list and the org's console. */
export const DATA_REQUEST_COPY = {
  title: 'Data requests',
  portalTitle: 'Your data',
  new: 'New request',
  ask: 'Ask for data',
  none: 'No requests',
  noneHere: 'No requests here',
  noOrgs: 'No passes to ask about',
  kind: { export: 'Copy of data', erasure: 'Delete data' } satisfies Record<
    DataRequestKind,
    string
  >,
  kindShort: { export: 'Copy', erasure: 'Delete' } satisfies Record<DataRequestKind, string>,
  decline: {
    legal_obligation: 'Legal obligation',
    contract: 'Contract',
    not_identified: 'Person not identified',
    other: 'Other',
  } satisfies Record<DeclineReason, string>,
  approve: 'Approve',
  declineAction: 'Decline',
  extend: 'Extend',
  withdraw: 'Withdraw',
  download: 'Download',
  exportReady: 'Copy ready',
  holder: 'Holder',
  onBehalf: 'On behalf',
  extendedOn: 'Extended',
  receiptTitle: 'Receipt',
  detailsTitle: 'Request',
  filterState: 'State',
  allStates: 'All',
  approveConfirm: (what: string) =>
    `Approve? ${what} is deleted and the passes stop working. This cannot be undone.`,
  withdrawConfirm: 'Withdraw this request?',
  due: (date: string) => `Due ${date}`,
  closed: (date: string) => `Closed ${date}`,
  passes: (n: number) => `${n} ${n === 1 ? 'pass' : 'passes'}`,
} as const;
