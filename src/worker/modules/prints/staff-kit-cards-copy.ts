import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';

const NAME = '[name]';

/** Words only the pocket cards and the Lobby card print; verdict, rule and situation words come from the shared copy. */
export const CARD_COPY = {
  /** Role names as the cards print them: the device is the Lobby, code ids stay `kiosk`. */
  role: { scanner: 'Scanner', desk: 'Desk', kiosk: 'Lobby', manager: 'Manager' },
  pocketCard: 'Pocket card',
  backEyebrow: 'If it comes up',
  houseRule: 'House rule',
  houseRuleIcon: 'id-card-lanyard',
  lobbySays: 'What the Lobby says',
  /** What a guest's first name reads as in a printed line. */
  namePlaceholder: NAME,
  lobbySentences: [
    { say: CUSTOMER_COPY.greet.replace('{name}', NAME), do: 'Nothing to do.' },
    { say: CUSTOMER_COPY.refusedLine, do: 'Scan their pass on your device.' },
    { say: KIOSK_COPY.state.still, do: 'It goes home by itself.' },
    { say: KIOSK_COPY.state.paused, do: 'Paused.' },
    {
      say: `${KIOSK_COPY.failure.offline} / ${CUSTOMER_COPY.reconnecting}`,
      do: 'Check them in on your device.',
    },
  ],
  /** The Lobby's own wording for card rows whose shared title still says the old name. */
  lobbySentTitle: 'Lobby sent them',
  openChecks: ['Online', `${CUSTOMER_COPY.welcome} showing`, 'Guided Access on'],
  managerTonight: 'Manager tonight',
  secondManager: 'Second manager',
  reachBy: 'Reach by',
  /** Lobby card. */
  lobbyCard: 'Lobby card',
  blocks: {
    setOut: 'Set it out',
    watch: 'Watch it',
    help: 'Help a refused guest',
    close: 'Close it',
    hours: 'Staffed hours',
    manager: 'Manager line',
  },
  setOutChecks: [
    'Charged and plugged in',
    'Mounted at eye height',
    'Guided Access (iPad) or screen pinning (Android)',
    `Screen shows ${CUSTOMER_COPY.welcome}`,
    'Online on the device page',
    'Your staff device ready',
  ],
  watch: `Stay where you see the screen. ${CUSTOMER_COPY.refusedLine} means come to you. ${KIOSK_COPY.state.still} then home, by itself.`,
  help: [
    'Scan their pass on your device. Your screen says why.',
    'Then follow the Door guide.',
    `Lobby offline: ${CUSTOMER_COPY.refusedLine} after 10s; check them in on your device.`,
  ],
  close: ['Pause on the device page.', `It shows ${KIOSK_COPY.state.paused}.`, 'Do not revoke.'],
  midnight: 'midnight',
  closed: 'closed',
  moreDates: 'and {n} more dates in the Console.',
  hoursFrom: 'Set on the Lobby {name}.',
  timesIn: 'Times are {zone}.',
  hoursNone: 'No staffed hours set: always staffed.',
  outside: 'Outside them, refused guests read:',
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
} as const;
