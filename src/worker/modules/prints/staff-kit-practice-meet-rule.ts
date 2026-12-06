import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { ASSURANCE_LEVEL_LABEL, SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { BUTTON_COPY, RULE_READ_LINE } from '../../../shared/copy/scan-practice.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { RULE } from '../../../shared/staff-training/rule.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { coach, ex, heading, table, words } from './staff-kit-practice-meet-ui.ts';
import { verdictTag } from './staff-kit-tag.ts';

const EYEBROW = MEET_COPY.part.meet;

/** C. The four colours: the one rule, the buttons, what red means. */
export function coloursPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  f.start(MEET_COPY.colours.title, true, EYEBROW);
  words(f, RULE_READ_LINE, { semi: true });
  f.y += 2;
  const w = (f.g.w - 6) / 2;
  for (let r = 0; r < 2; r++) {
    const used = [0, 1].map((c) => {
      const row = RULE[r * 2 + c];
      return row ? verdictTag(f.page, row, f.g.x + c * (w + 6), f.y, w, f.meta.size) : 0;
    });
    f.y += Math.max(...used) + 5;
  }
  words(f, MEET_COPY.colours.order);
  heading(f, MEET_COPY.colours.buttons);
  const lines: string[] = [
    BUTTON_COPY.let_in,
    BUTTON_COPY.done,
    BUTTON_COPY.undo,
    ...(facts.approval ? [BUTTON_COPY.ask_manager, BUTTON_COPY.manager_pin] : []),
    ...(facts.desk ? [BUTTON_COPY.seen] : []),
  ];
  for (const l of lines) words(f, ex(l, { n: '2', name: 'Sam Practice' }));
  f.y += 2;
  words(f, MEET_COPY.colours.onRed, { semi: true });
  f.y += 2;
  coach(f, 'happy', MEET_COPY.coachColours);
}

/** E. Signing in: PIN, badge, step-up and the rules. Blocks show on their own signal. */
export function signInPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const s = MEET_COPY.signIn;
  const steps = (xs: readonly string[]): void => {
    for (const [i, t] of xs.entries()) words(f, `${i + 1}. ${t}`, { x: f.g.x + 3, w: f.g.w - 3 });
  };
  f.start(s.title, true, EYEBROW);
  heading(f, s.pin);
  steps([SCAN_COPY.boot.whoIsScanning, SCAN_COPY.boot.enterPin, s.pinSteps[2]]);
  words(f, `${SCAN_STAFF_COPY.usePin}. ${ex(SCAN_COPY.boot.wrongPin, { n: '2' })}`, {
    role: 'caption',
  });
  words(
    f,
    `${SCAN_STAFF_COPY.resetFirst} ${SCAN_STAFF_COPY.resetGet}, ${SCAN_STAFF_COPY.resetShown}, ${SCAN_STAFF_COPY.resetReady}, ${SCAN_STAFF_COPY.resetTypeBack}.`,
    { role: 'caption' },
  );
  if (facts.badge) {
    heading(f, s.badge);
    steps([
      SCAN_BADGE_COPY.useBadge,
      SCAN_BADGE_COPY.showBadge,
      `${SCAN_BADGE_COPY.badgeRead}. ${SCAN_BADGE_COPY.enterPin}`,
      SCAN_BADGE_COPY.signedIn,
    ]);
    words(
      f,
      [
        SCAN_BADGE_COPY.cantSignIn,
        SCAN_BADGE_COPY.notBadge,
        SCAN_BADGE_COPY.codeExpired,
        SCAN_BADGE_COPY.codeUsed,
      ].join(' '),
      { role: 'caption' },
    );
  }
  if (facts.stepUp) {
    heading(f, s.more);
    words(f, s.moreLine);
    const levels = Object.values(ASSURANCE_LEVEL_LABEL).join(' · ');
    words(
      f,
      `${ex(SCAN_BADGE_COPY.needsLevel, { level: ASSURANCE_LEVEL_LABEL.medium })} ${levels}. ${SCAN_BADGE_COPY.stepUp}.`,
      { role: 'caption' },
    );
  }
  heading(f, s.rules);
  words(f, s.ruleOne);
  words(f, s.ruleTwo);
  f.y += 2;
  coach(f, 'ready', MEET_COPY.coachSignIn);
}

/** D. Your screens: every device at this door, and what the guest sees on the Marquee. */
export function screensPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const s = MEET_COPY.screens;
  f.start(s.title, true, EYEBROW);
  const rows = [
    ...(facts.scanner ? [s.rows.scanner] : []),
    ...(facts.desk ? [s.rows.operator, s.rows.desk] : []),
    ...(facts.monitor ? [s.rows.monitor] : []),
    ...(facts.marquee ? [s.rows.marquee] : []),
    ...(facts.lobby ? [s.rows.lobby] : []),
    ...(facts.duo ? [s.rows.duo] : []),
    ...(facts.desk ? [s.rows.roll] : []),
  ];
  table(f, [0.22, 0.78], rows);
  if (facts.marquee) {
    heading(f, `${s.guestSees} · ${s.youDo}`);
    table(f, [0.4, 0.6], s.marquee);
  }
  words(f, s.fixed, { role: 'caption' });
  f.y += 2;
  coach(f, 'ready', MEET_COPY.coachScreens);
}
