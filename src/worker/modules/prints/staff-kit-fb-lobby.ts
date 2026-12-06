import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { aim, type Box, button, pinDots, tablet } from './staff-kit-draw-fb.ts';
import type { Screen } from './staff-kit-fb-screens.ts';
import type { KitPage } from './staff-kit-model.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Drawn Lobby tablets for the Opening the Lobby steps. Guest words never turn red: a refusal reads "Please see the desk". */

const head = () => ({ ...typeStyle('caption'), font: 'semibold' as const, size: pt(5) });
const small = () => ({ ...typeStyle('caption'), size: pt(4.5) });

function words(page: KitPage, s: Box, lines: readonly string[], y = s.y + s.h * 0.38): void {
  const st = head();
  const lh = page.pen.lineHeight(st);
  lines.forEach((l, i) => {
    page.text(l, s.x, y + i * lh, st, 'center', s.w);
  });
}

const frame =
  (draw: (page: KitPage, s: Box, accent: string) => void): Screen =>
  (page, b, accent) =>
    draw(page, tablet(page, b), accent);

const guest = (PERSONAS.morgan.name ?? '').split(' ')[0] ?? '';

const SCREENS: Record<string, Screen> = {
  'kiosk.set_out': frame((page, s) => {
    aim(page, { x: s.x + s.w / 2 - 3.5, y: s.y + 1.2, w: 7, h: 7 });
    words(page, s, [KIOSK_COPY.home.welcome], s.y + s.h - 4.2);
  }),
  'kiosk.guest_view': frame((page, s) => {
    words(page, s, [KIOSK_COPY.pass.greet.replace('{name}', guest)]);
  }),
  'kiosk.refusal': frame((page, s) => {
    page.icon('signpost', s.x + s.w / 2 - 2, s.y + 1.4, 4, COLORS.ink);
    words(page, s, [KIOSK_COPY.failure.seeDesk], s.y + 6.6);
    page.text(KIOSK_COPY.staff.staff, s.x + s.w - 7, s.y + s.h - 3, small(), 'center', 7);
  }),
  'kiosk.help': frame((page, s, accent) => {
    page.text(KIOSK_COPY.staff.pinTitle, s.x, s.y + 0.4, head(), 'center', s.w);
    pinDots(page, s.x + s.w / 2, s.y + 4, 6, 3);
    page.text(KIOSK_COPY.staff.badgeScan, s.x, s.y + 6.6, small(), 'center', s.w);
    button(
      page,
      { x: s.x + 2, y: s.y + s.h - 4.6, w: s.w - 4, h: 4.2 },
      KIOSK_COPY.staff.admitAnyway,
      accent,
      {
        primary: true,
      },
    );
  }),
  'kiosk.close': frame((page, s) => {
    page.icon('pause', s.x + s.w / 2 - 2, s.y + 1.6, 4, COLORS.ink);
    words(page, s, [KIOSK_COPY.state.paused], s.y + 7);
  }),
};

/** The drawn tablet for a Lobby step, if the step has one. */
export const lobbyScreen = (stepId: string): Screen | undefined => SCREENS[stepId];
