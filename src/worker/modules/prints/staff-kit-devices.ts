import { COLORS } from './pdf-kit.ts';
import type { KitPage } from './staff-kit-model.ts';
import { circleD } from './staff-kit-shapes.ts';
import { pt, WHITE } from './staff-kit-tokens.ts';

/** The door's device kinds, drawn as line icons. */
export type DeviceKind = 'scanner' | 'operator' | 'monitor' | 'marquee' | 'lobby' | 'duo' | 'roll';

const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

/**
 * A device drawn in line art inside a `s` mm square at x, y: the camera-first phone with its aim and input bar, the desk window,
 * the board, the guest-facing screen, the kiosk, the two-screen Duo and the roll-call siren.
 * `accent` marks the part the device is known by (the aim, the guest, the second screen).
 */
export function deviceIcon(
  page: KitPage,
  kind: DeviceKind,
  x: number,
  y: number,
  s: number,
  accent: string = COLORS.ink,
): void {
  const k = s / 48;
  // Absolute M, L, H, V, Q and Z only: H takes an x, V a y, the rest alternate x and y.
  const scaleD = (d: string): string =>
    d.replace(/([MLHVQZ])([^MLHVQZ]*)/g, (_m, c: string, args: string) => {
      const vs = args.match(/-?\d+(\.\d+)?/g) ?? [];
      const out = vs.map((v, i) => {
        const isX = c === 'H' || (c !== 'V' && i % 2 === 0);
        return n(Number(v) * k + (isX ? x : y));
      });
      return `${c}${out.join(' ')}`;
    });
  const w = pt(1.5);
  const ink = (d: string, o: { dash?: [number, number]; color?: string } = {}): void =>
    page.path(scaleD(d), { stroke: o.color ?? COLORS.ink, w, ...(o.dash ? { dash: o.dash } : {}) });
  const box = (bx: number, by: number, bw: number, bh: number, r: number, fill = false): void =>
    page.rect(
      { x: x + bx * k, y: y + by * k, w: bw * k, h: bh * k },
      fill ? { fill: COLORS.ink, r: r * k } : { fill: WHITE, stroke: COLORS.ink, w, r: r * k },
    );
  switch (kind) {
    case 'scanner': {
      box(14, 2, 20, 44, 4);
      for (const [cx, cy, dx, dy] of [
        [18, 11, 1, 1],
        [30, 11, -1, 1],
        [18, 29, 1, -1],
        [30, 29, -1, -1],
      ] as const)
        ink(`M${cx} ${cy + dy * 3}L${cx} ${cy}L${cx + dx * 3} ${cy}`, { color: accent });
      ink('M14 36H34');
      box(17, 38.5, 5, 5, 2.5, true);
      box(24.5, 38.5, 7, 5, 2.5);
      return;
    }
    case 'operator': {
      box(2, 8, 44, 30, 4);
      ink('M7 14H20M7 20H22M7 25H22M7 30H22');
      box(26, 18, 15, 14, 1);
      return;
    }
    case 'monitor': {
      box(2, 6, 44, 28, 2);
      ink('M9 28V20M14 28V14M19 28V22M26 14H40M26 20H40M26 26H36M24 34V41M16 41H32');
      return;
    }
    case 'marquee': {
      box(2, 8, 32, 24, 2);
      ink('M10 16H26M13 22H23M18 32V40M11 40H25');
      page.path(circleD(x + 41 * k, y + 15 * k, 3.5 * k), { stroke: accent, w });
      ink('M35 31Q35 22 41 22Q47 22 47 31', { color: accent });
      return;
    }
    case 'lobby': {
      box(13, 4, 22, 32, 3);
      ink('M18 11H30M18 16H30M24 36V41M14 46L24 41L34 46');
      box(18, 22, 12, 7, 2);
      ink('M18 25.5H30');
      return;
    }
    case 'duo': {
      box(4, 10, 24, 20, 2);
      ink('M8 16H18M8 21H14M16 30V35M8 38H26M6 34V38');
      ink('M22 14H44V32H22Z', { dash: [pt(2.5), pt(2)], color: accent });
      return;
    }
    case 'roll': {
      ink('M16 38V26Q16 18 24 18Q32 18 32 26V38M12 38H36V43H12ZM22 38V28');
      ink('M24 9V12M12 14L14 16M36 14L34 16M7 26H10M38 26H41', { color: accent });
      return;
    }
  }
}
