import type { DataRequestKind, DeclineReason } from '../contracts/data-requests.ts';
import { DATA_CLASSES, type RetentionClass } from '../privacy/data-classes.ts';

/** Words shared by the about page, the summary, settings, data requests and their emails. */
export const PRIVACY_COPY = {
  aboutTitle: 'About this pass',
  linkAnyone: 'Anyone with this link can open this pass.',
  keepsHeading: (org: string) => `What ${org} keeps`,
  questionsHeading: 'Questions',
  requestLink: (org: string) => `Ask ${org} for your data or to delete it`,
  platformLine: (org: string) => `PassBook runs this page for ${org}.`,
  untilDeleted: 'Until the organization deletes the pass',
  days: (n: number) => (n === 1 ? '1 day' : `${n} days`),
  visitorLine: (n: number) => `Deleted ${PRIVACY_COPY.days(n)} after your visit`,
  photoLine: (n: number) => `${PRIVACY_COPY.days(n)} after the pass ends`,
  shorterFrom: (date: string) => `Shorter retention starts ${date}.`,
  settingsShorter: 'Shorter retention starts after a 7-day delay. Change it back to keep the data.',
  retentionEmailSubject: (cls: RetentionClass, days: number) =>
    `Retention for ${DATA_CLASSES[cls].label.toLowerCase()} shortens to ${PRIVACY_COPY.days(days)}`,
  retentionEmailBody: (cls: RetentionClass, days: number, date: string) =>
    `Retention for ${DATA_CLASSES[cls].label.toLowerCase()} shortens to ${PRIVACY_COPY.days(days)} on ${date}. Change it back in Settings to keep the data.`,
  holdOrgEmailSubject: 'Legal hold placed',
  holdOrgEmailBody: 'A legal hold now pauses deletion for your organization.',
  holdReleaseEmailSubject: 'Legal hold released',
  holdReleaseEmailBody: 'Deletion for your organization resumes.',
  platformHoldCannotRelease: 'PassBook placed this hold. Ask PassBook to release it.',
  requestDeleteConfirm: (org: string) =>
    `Ask ${org} to delete your passes and their history? Your passes stop working once they do.`,
  requestExportConfirm: (org: string) => `Ask ${org} for a copy of your data?`,
  requestOnHold: 'On hold',
  requestOverdue: 'Overdue',
  requestDuplicate: 'A request for this person is already open.',
  requestErased: (n: number) => `${n} ${n === 1 ? 'pass' : 'passes'} deleted`,
  connectionWarning: (name: string) =>
    `From ${name}. Remove them there too, or the next sync issues a new pass.`,
} as const;

export const DATA_REQUEST_STATE_TEXT = {
  open: 'Open',
  erasing: 'Deleting',
  on_hold: 'On hold',
  done: 'Done',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
} as const;

export const VERIFIED_BY_TEXT = {
  in_person: 'In person',
  email_link: 'Email link',
  contract: 'Contract',
  other: 'Other',
} as const;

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
  withdrawConfirmFor: (org: string) => `Withdraw your request to ${org}?`,
  startsIn: (left: string, at: string) => `Deletes in ${left}, at ${at}`,
  downloadFailed: 'Could not download the copy. Try again.',
  progress: {
    passes: 'Waiting for Wallet providers to remove the pass.',
    scrub: 'Deleting the data held for these passes.',
    receipt: 'Writing the receipt.',
  } satisfies Record<'passes' | 'scrub' | 'receipt', string>,
  facts: {
    kind: 'Kind',
    filed: 'Filed',
    due: 'Due',
    closed: 'Closed',
    passes: 'Passes',
    checked: 'Checked',
    note: 'Note',
    decline: 'Decline',
    response: 'Response',
  },
  receipt: {
    written: 'Written',
    deleted: 'Deleted',
    anonymised: 'Anonymised',
    chain: 'Chain',
    verified: 'Verified',
    notVerified: 'Not verified',
    number: 'Number',
    digest: 'Passes digest',
    mac: 'MAC',
    downloadFailed: 'Could not download the receipt.',
    downloadTitle: 'Could not download',
  },
  toast: {
    approved: 'Request approved',
    withdrawn: 'Request withdrawn',
    declined: 'Request declined',
    extended: 'Request extended',
    sent: 'Request sent',
    filed: 'Request filed',
  },
  form: {
    enterEmail: 'Enter their email.',
    chooseChecked: 'Choose how you checked.',
    chooseOrg: 'Choose an organization.',
    chooseReason: 'Choose a reason.',
    writeMessage: 'Write the message.',
    choose: 'Choose',
    send: 'Send request',
    kind: 'Kind',
    organization: 'Organization',
    note: 'Note',
  },
  withdrawLabel: (org: string) => `Withdraw request to ${org}`,
  approveTitle: 'Approve request?',
  due: (date: string) => `Due ${date}`,
  closed: (date: string) => `Closed ${date}`,
  passes: (n: number) => `${n} ${n === 1 ? 'pass' : 'passes'}`,
} as const;
