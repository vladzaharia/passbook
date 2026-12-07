import { LIVE_CODE_COPY } from '../../../shared/copy/live-code.ts';
import { PRINT_STOCK } from '../../../shared/copy/print-stock.ts';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { CUSTOMER_COPY, CUSTOMER_REASON_SUB } from '../../../shared/copy/scan-customer.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { SCAN_TAG_COPY } from '../../../shared/copy/scan-tags.ts';
import { fillExample } from './staff-kit-practice-copy.ts';

/** A reason as the screen shows it, "Headline · Sub"; a code row joins several with newlines. */
const reason = (k: keyof typeof SCAN_REASON_COPY): string =>
  `${fillExample(SCAN_REASON_COPY[k].headline)} · ${fillExample(SCAN_REASON_COPY[k].sub)}`;

/** Words only the Meet the door pages print (02-content 2.3). Verdict and sign-in words are the app's own. */
export const MEET_COPY = {
  part: {
    meet: 'Meet the door',
    rehearse: 'Rehearse',
    real: 'The real thing',
    wrong: 'When it goes wrong',
    curtain: 'Curtain call',
  },
  read: 'read',
  rehearsal: 'Rehearsal',
  min: 'min',
  sec: 's',
  page: 'p',
  forLabel: 'For',
  inGuide: 'In this guide',
  lobby: 'Lobby',
  /** Greenlight: the approval feature's own words (branding 08-approval). */
  greenlight: {
    needs: 'Needs a Greenlight',
    remote: 'Ask remotely',
    pin: 'Enter PIN',
    pinSheet: 'PIN',
    from: 'Greenlight from {name}.',
  },
  coachCover: 'Twenty minutes here saves a rough first shift.',
  coachRun: 'Let them press the wrong button.',
  coachColours: 'Green needs nothing. Every other colour does.',
  coachCodes: `${LIVE_CODE_COPY.name} changes. A screenshot reads ${SCAN_REASON_COPY.code_expired.headline}.`,
  coachCodesPlain: 'Not sure? Scan it. The card names it.',
  coachAccepted: "Don't know a pass? Check here first.",
  run: {
    title: 'Run sheet',
    need: 'You need',
    needScanner: 'A test scanner',
    liveSays: 'A Live one says Test pass',
    noPrinter: 'No printer: tap',
    needGuide: 'This guide, printed',
    needPocket: 'A pocket card each',
    needManager: 'A manager for Greenlight, or Sam',
    timeline: 'Timeline',
    meet: 'Meet the door',
    round: 'Practice round, everyone',
    role: 'Your role, in pairs',
    drill: 'Situations drill',
    signOff: 'Sign-off',
    name: 'Name',
    signLine: 'Mark them in Staff, Trained.',
    signConsole: 'On the Console, tap Sign off.',
  },
  colours: {
    title: 'The four colours',
    buttons: 'What each button does',
    onRed: 'On red, a manager can fix the pass. Nobody can let this scan in.',
    order: 'Shape first. Then the word. Then the colour.',
    final: 'Final: no one lets it in.',
  },
  screens: {
    title: 'Your screens',
    rows: {
      scanner: {
        name: 'Scanner',
        lead: 'Scan codes. Read the card. Act on it.',
        info: [
          ['Who', 'Door staff.'],
          ['Guests see', 'Nothing, unless a Marquee follows it.'],
        ],
      },
      operator: {
        name: 'Operator',
        lead: "The desk. Find people by name. Fix what the door couldn't.",
        info: [
          [
            'Tabs',
            `${OPERATOR_COPY.tabs.activity} · ${OPERATOR_COPY.tabs.problems} · ${OPERATOR_COPY.tabs.inside}`,
          ],
          ['Search', OPERATOR_COPY.field.label],
          ['Who', 'Desk and managers.'],
        ],
        note: 'Desk is the job at the Operator. It can Let in with a reason.',
      },
      monitor: {
        name: 'Monitor',
        lead: 'A board. It never scans or acts.',
        info: [
          ['Public', 'Counts only.'],
          ['Staff', 'Names too.'],
        ],
      },
      marquee: {
        name: 'Marquee',
        lead: 'Faces the guest. It never shows the reason. Your screen does.',
      },
      lobby: { name: 'Lobby', lead: "Guests check themselves in. It calls you when it can't." },
      duo: {
        name: 'Duo',
        lead: 'One device, two screens: Operator inside, Marquee outside. The outside screen is read-only.',
      },
      roll: {
        name: 'Roll call',
        lead: "On the Operator, Roll call lists who's in, for an evacuation.",
        note: 'Not practised.',
      },
    },
    guestSees: 'Guest sees',
    youDo: 'You do',
    marquee: [
      [CUSTOMER_COPY.welcome, "Nothing. It's ready."],
      [CUSTOMER_COPY.checkingPass, 'Wait. Under a second.'],
      [CUSTOMER_COPY.checkedIn, 'Let them in.'],
      [CUSTOMER_COPY.refusedLine, 'Read your screen. It says why.'],
      [CUSTOMER_REASON_SUB.capacity_full ?? '', 'Hold the line.'],
      [CUSTOMER_COPY.entryUndone, 'You pressed Undo. Check them in again if right.'],
      [CUSTOMER_COPY.reconnecting, "You're offline."],
    ],
    fixedHead: "Can't change it here",
    fixed: 'An admin switches a device type in the Console. Not at the device.',
  },
  signIn: {
    title: 'Signing in',
    pin: 'With your PIN',
    badge: 'BadgeIn',
    more: 'Step-up',
    rules: 'Rules',
    pinSteps: [
      ['Enter your PIN', 'Cover the keypad as you type.'],
      ["Who's scanning?", 'Only if the PIN is shared.'],
      ['Scan screen', 'It opens. Tap'],
    ],
    badgeNote: 'To the camera, or tap it.',
    wrong: 'Wrong PIN',
    lockWait: '5 min',
    moreLine: 'Some actions need a stronger sign-in. You see one prompt.',
    cant: 'Can’t? Ask a manager, in person.',
    ruleOne: ['Your PIN is yours.', 'Nobody asks for it: not a manager, not an admin.'],
    ruleTwo: 'Leaving the device?',
    ruleNext: 'The next person signs in with their own PIN.',
    newPin: 'New PIN',
    resetCaps: [
      ['Get new PIN', 'Someone else has your PIN.'],
      ['Remember this PIN', 'Shown once. Keep it to yourself.'],
      ['Type it back', 'Wrong? Tap'],
    ],
  },
  codes: {
    title: 'Codes at this door',
    lead: 'One pass can carry several codes. This door takes these.',
    sameHead: 'Same pass.',
    same: 'One pass, many codes. After one checks in, the rest say Already in.',
    cols: ['Looks like', 'You do', 'If it fails, the screen says'],
    offline: 'Tags need a connection. Scan the pass QR instead.',
    wallet: [
      'Wallet code',
      'The code on the pass in their phone wallet.',
      'Aim at the code.',
      'Brighten the screen, tilt it. Then Look up.',
    ],
    live: [
      'LiveCode',
      'A code on their phone that changes by itself.',
      'Scan it on their phone.',
      [reason('rolling_static'), reason('code_expired')].join('\n'),
    ],
    trueTag: [
      'TrueTag',
      'A card, fob, sticker or wristband with the seal.',
      'Hold it to the top of the phone.',
      [reason('tag_invalid'), reason('tag_lost'), reason('tag_not_allowed')].join('\n'),
      [
        `iPhone: tap ${SCAN_TAG_COPY.tag.readButton} first.`,
        `Reader: ${SCAN_TAG_COPY.tag.usb}.`,
      ].join('\n'),
    ],
    basic: [
      'Basic tag',
      'The same tag, without the seal. It can be copied.',
      'Tap it, then look at the photo.',
      [reason('tag_invalid'), reason('tag_lost')].join('\n'),
    ],
    /** A made-up pass code: two groups of four, digits in the brand colour. */
    sample: 'H6K3 4V5J',
    quad: [
      'Pass code',
      'Two groups of four, printed under the code. Practice codes start with TEST.',
      'Tap Look up. Type it.',
      reason('ambiguous'),
    ],
    print: [
      'PassPrint',
      'Card is wallet size. Paper is a page. The code sits in the art.',
      'Scan the code on the card.',
      [reason('print_replaced'), reason('print_voided')].join('\n'),
    ],
  },
  accepted: {
    title: 'Accepted passes',
    lead: 'This door takes these passes.',
    email: 'The email has no code. Ask them to tap Open your pass.',
    code: 'CODE',
    weAccept: 'We accept',
    onTablet: 'On a tablet',
    onPhone: 'On a phone',
    formsOf: 'The forms of one pass',
    bar: 'The wallet in the bottom bar.',
    tap: 'Tap',
    thisPass: 'The pass you just scanned. The camera stays live.',
    tapWallet: 'Tap the wallet',
    swipe: 'Swipe, or tap ›.',
    ask: {
      wallet: 'Scan the code on the pass.',
      email: 'Ask them to tap Open your pass.',
      page: 'Scan the code on the page.',
      card: 'Scan the code on the card.',
      paper: 'Scan the code on the paper.',
    },
    openPass: 'Open your pass',
    mailReady: 'Your pass is ready',
    mailHi: (name: string) => `Hi ${name},`,
    mailLine: (org: string) => `Your ${org} pass is here.`,
    yourPass: 'Your pass',
    noCode: 'No code here',
    // The scanner's own words (ACCEPTED_COPY in src/web/scan/accepted/copy.ts); the Worker cannot import web code.
    thisPassChip: 'This pass',
    next: 'Next pass',
    count: (n: number) => `Accepted passes · ${n}`,
    position: (i: number, n: number) => `${i} of ${n}`,
    forms: {
      wallet: 'In the wallet',
      email: 'In the email',
      page: 'On the pass page',
      card: PRINT_STOCK.card,
      paper: PRINT_STOCK.paper,
    },
  },
} as const;
