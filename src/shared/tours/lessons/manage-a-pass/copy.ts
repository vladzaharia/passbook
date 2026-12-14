/** Words of the manage-a-pass lesson. */
export const COPY = {
  title: 'Manage a pass',
  area: 'Passes',
  read: {
    chapter: 'Read the pass page',
    result: 'The Sync log tab is open.',
    devicesTitle: 'Devices',
    devicesBody: 'Open the Devices tab. A pass on a phone lists its device here.',
    syncTitle: 'Sync log',
    syncBody: 'Open the Sync log tab.',
  },
  edit: {
    chapter: 'Edit and update',
    result: 'You saved a change and updated devices.',
    fieldsTitle: 'Change a field',
    fieldsBody: 'Open Fields and change a value, such as the stamps.',
    notifyTitle: 'Notify',
    notifyBody:
      'Notify adds a lock-screen message and spends the daily notification budget. Leave it off.',
    saveTitle: 'Save',
    saveBody: 'Press Save in the bar at the bottom.',
    logTitle: 'Read the log',
    logBody: 'Open Sync log. Your save is listed.',
    updateTitle: 'Update devices',
    updateBody: 'Press Update devices in the header.',
  },
  lost: {
    chapter: 'Lost phone',
    result: 'The link was rotated, the pass voided, then unvoided.',
    moreTitle: 'More',
    moreBody: 'Open More in the header.',
    rotateTitle: 'Rotate link',
    rotateBody: 'Choose Rotate link and confirm. The old link stops working.',
    voidTitle: 'Void it',
    voidBody: 'Press Void and confirm.',
    unvoidTitle: 'Unvoid',
    unvoidBody: 'Press Unvoid.',
    strongTitle: 'Stronger tools',
    strongBody:
      'Open More. Remove from Wallet, New code and Delete are there. Each reaches the phone or every scanner at once.',
  },
} as const;
