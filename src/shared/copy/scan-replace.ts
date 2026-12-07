/** Replacing and restoring a device. The Console uses it now; the in-app Add scanner reuses it. */
export const SCAN_REPLACE_COPY = {
  /** The menu item. */
  action: 'Replace device',
  newDevice: 'New device',
  replaceNamed: (name: string) => `Replace ${name}`,
  title: (name: string) => `Replace ${name}`,
  line: (name: string) => `${name} is removed when the new device pairs.`,
  confirm: 'Replace',
  restore: 'Restore',
  restoreTitle: (name: string) => `Restore ${name}`,
  /** Shown when a replace finds the device already removed. */
  removed: (name: string) => `${name} was removed.`,
  couldNot: 'Could not replace the device',
  couldNotRestore: 'Could not restore the device',
  couldNotDrop: 'Could not remove the new device',
  couldNotName: 'Could not name the new device',
} as const;
