import { LIVE_CODE_COPY } from './live-code.ts';

/** The LiveCode tile on the portal's pass detail and the Account badges card. */
export const HOLDER_LIVE_COPY = {
  title: LIVE_CODE_COPY.name,
  alt: LIVE_CODE_COPY.name,
  loading: `Loading ${LIVE_CODE_COPY.name}`,
  offline: 'Offline',
  reconnecting: 'Reconnecting',
  retry: 'Retry',
  changePin: 'Change PIN',
  currentPin: 'Current PIN',
  newPin: 'New PIN',
  pinChanged: 'PIN changed',
  pinFailed: 'Could not change PIN. Try again.',
  pinWrong: 'Current PIN is wrong.',
  approvals: 'Approvals',
  showCode: `Show ${LIVE_CODE_COPY.name}`,
  hideCode: `Hide ${LIVE_CODE_COPY.name}`,
} as const;
