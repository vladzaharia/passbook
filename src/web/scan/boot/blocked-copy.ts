import type { ScanSessionHook } from './use-scan-session.ts';

/** The title and line of the boot's `blocked` stage; a screen on the wrong network says so. */
export const blockedCopy = (block: ScanSessionHook['block']) =>
  block === 'wrong_network'
    ? { title: 'Not allowed on this network', line: 'Use the network this screen was set up for.' }
    : { title: 'Scanner unavailable', line: 'Check the connection and try again.' };
