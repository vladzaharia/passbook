/** The holder's approvals page and the receipt mail. */
export const MY_APPROVALS_COPY = {
  receiptMail:
    'Your badge approved {line} at {org}, asked by {requester}. If this was not you, choose Not me.',
  notMeConfirm: 'Your badge link ends and an admin is told.',
  approvalsEmpty: 'No approvals yet.',
  approvalsTitle: 'Approvals',
  approvalState: { granted: 'Granted', used: 'Used', disowned: 'Not me' },
  approvalMeta: '{requester} on {device}',
  notMeDone: 'Badge link ended.',
} as const;
