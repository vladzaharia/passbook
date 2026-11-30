/** Scanner words for the handheld's trays: Manager PIN. `{n}` marks a value. */
export const SCAN_TRAY_COPY = {
  delete: 'Delete',
  close: 'Close',
  searching: 'Searching…',
  results: '{n} results.',
  tooMany: 'Too many lookups. Try again in {n} s.',
  pin: {
    title: 'Manager PIN',
    approves: 'Approves: {action}',
    manager: 'Manager',
    desk: 'Desk',
    change: 'Change',
    approvedBy: 'Approved by {staff}',
    choose: 'Choose who approves',
    dots: 'PIN, {n} of {len} digits',
    count: '{n} of {len} digits',
    cleared: 'PIN cleared.',
    unreachable: "Couldn't check the PIN. Try again.",
    thisAction: 'this action',
    checking: 'Checking PIN…',
    noManagers: 'No managers on this session.',
  },
} as const;
