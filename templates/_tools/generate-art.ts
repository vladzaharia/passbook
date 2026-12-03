// Writes the artwork of the blueprints (templates/starter-*). Deterministic: same bytes every run.
// Usage: node templates/_tools/generate-art.ts [outDir] [slug]
// Logos are trimmed marks, thumbnails are rounded on transparent, motifs sit at the trailing or
// bottom edge (HIG, June 2026). @2x and @3x only. Then run `npm run gen`.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WHITE, PALETTE } from './math.ts';
import { icon, logo } from './marks.ts';
import { balanceStrip, couponStrip, genericThumb, routeFooter } from './painters-cards.ts';
import { accessThumb } from './painters-access.ts';
import {
  BOOKING, ID, PACK, PERMIT, PICKUP, TIMED, TRANSIT,
  bookingThumb, idThumb, packStrip, permitThumb, pickupThumb, transitFooter,
} from './painters-blueprints.ts';
import { hex } from './math.ts';
import {
  CREDENTIAL, HOTEL, MULTI, STAFF, VISITOR,
  credentialThumb, hotelThumb, multiArt, multiBackground, multiThumb, staffThumb, visitorThumb,
} from './painters-blueprints2.ts';
import { eventArt, eventBackground, eventThumb, posterArt } from './painters-scenes.ts';
import { credentialArt, membershipArt, permitArt } from './painters-poster-prove.ts';
import { dayArt, hotelArt, monthlyArt } from './painters-stays.ts';
import { accessPoster, guestPoster, staffPoster, timedBackground, timedPoster, timedThumb, visitorPoster } from './painters-access-posters.ts';
import { type Painter, png } from './png.ts';

interface Slot {
  file: string;
  w: number;
  h: number;
  paint: Painter;
}

/** Slots per blueprint package. Add the stamp card's slots here when its painters exist. */
export const BLUEPRINTS: Record<string, Slot[]> = {
  'starter-generic': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.ink.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'thumbnail', w: 90, h: 90, paint: genericThumb },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: membershipArt },
  ],
  'starter-access-card': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.cobalt.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: accessPoster },
    { file: 'thumbnail', w: 90, h: 90, paint: accessThumb },
  ],
  'starter-poster-generic': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.violet.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: posterArt },
  ],
  'starter-event-ticket': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.berry.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'secondaryLogo', w: 12, h: 12, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: eventArt },
    { file: 'background', w: 343, h: 503, paint: eventBackground },
    { file: 'thumbnail', w: 90, h: 90, paint: eventThumb },
  ],
  'starter-coupon': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.tangerine.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'strip', w: 375, h: 144, paint: couponStrip },
  ],
  'starter-boarding-pass': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.sky.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'footer', w: 268, h: 15, paint: routeFooter },
  ],
  'starter-store-card': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.teal.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'strip', w: 375, h: 144, paint: balanceStrip },
  ],
  'starter-pack': [
    { file: 'icon', w: 38, h: 38, paint: icon(PACK.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'strip', w: 375, h: 144, paint: packStrip },
  ],
  'starter-timed-ticket': [
    { file: 'icon', w: 38, h: 38, paint: icon(TIMED.bg, hex('#FFF8E7')) },
    { file: 'logo', w: 50, h: 50, paint: logo(hex('#FFF8E7')) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(hex('#FFF8E7')) },
    { file: 'secondaryLogo', w: 12, h: 12, paint: logo(hex('#FFF8E7')) },
    { file: 'artwork', w: 358, h: 448, paint: timedPoster },
    { file: 'background', w: 343, h: 503, paint: timedBackground },
    { file: 'thumbnail', w: 90, h: 90, paint: timedThumb },
  ],
  'starter-transit-ticket': [
    { file: 'icon', w: 38, h: 38, paint: icon(TRANSIT.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'footer', w: 268, h: 15, paint: transitFooter },
  ],
  'starter-booking': [
    { file: 'icon', w: 38, h: 38, paint: icon(BOOKING.bg, BOOKING.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(BOOKING.fg) },
    { file: 'thumbnail', w: 90, h: 90, paint: bookingThumb },
  ],
  'starter-pickup': [
    { file: 'icon', w: 38, h: 38, paint: icon(PICKUP.bg, PICKUP.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(PICKUP.fg) },
    { file: 'thumbnail', w: 90, h: 90, paint: pickupThumb },
  ],
  'starter-permit': [
    { file: 'icon', w: 38, h: 38, paint: icon(PERMIT.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'thumbnail', w: 90, h: 90, paint: permitThumb },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: permitArt },
  ],
  'starter-monthly-pass': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.cobalt.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'thumbnail', w: 90, h: 90, paint: accessThumb },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: monthlyArt },
  ],
  'starter-day-pass': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.sky.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'thumbnail', w: 90, h: 90, paint: accessThumb },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: dayArt },
  ],
  'starter-guest-pass': [
    { file: 'icon', w: 38, h: 38, paint: icon(PALETTE.tangerine.bg) },
    { file: 'logo', w: 50, h: 50, paint: logo(WHITE) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(WHITE) },
    { file: 'artwork', w: 358, h: 448, paint: guestPoster },
    { file: 'thumbnail', w: 90, h: 90, paint: accessThumb },
  ],
  'starter-multi-day-pass': [
    { file: 'icon', w: 38, h: 38, paint: icon(MULTI.bg, MULTI.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(MULTI.fg) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(MULTI.fg) },
    { file: 'secondaryLogo', w: 12, h: 12, paint: logo(MULTI.fg) },
    { file: 'artwork', w: 358, h: 448, paint: multiArt },
    { file: 'background', w: 343, h: 503, paint: multiBackground },
    { file: 'thumbnail', w: 90, h: 90, paint: multiThumb },
  ],
  'starter-hotel-stay': [
    { file: 'icon', w: 38, h: 38, paint: icon(HOTEL.bg, HOTEL.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(HOTEL.fg) },
    { file: 'thumbnail', w: 90, h: 90, paint: hotelThumb },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(HOTEL.fg) },
    { file: 'artwork', w: 358, h: 448, paint: hotelArt },
  ],
  'starter-credential': [
    { file: 'icon', w: 38, h: 38, paint: icon(CREDENTIAL.bg, CREDENTIAL.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(CREDENTIAL.fg) },
    { file: 'thumbnail', w: 90, h: 90, paint: credentialThumb },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(CREDENTIAL.fg) },
    { file: 'artwork', w: 358, h: 448, paint: credentialArt },
  ],
  'starter-staff-badge': [
    { file: 'icon', w: 38, h: 38, paint: icon(STAFF.bg, STAFF.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(STAFF.fg) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(STAFF.fg) },
    { file: 'artwork', w: 358, h: 448, paint: staffPoster },
    { file: 'thumbnail', w: 90, h: 90, paint: staffThumb },
  ],
  'starter-visitor-pass': [
    { file: 'icon', w: 38, h: 38, paint: icon(VISITOR.bg, VISITOR.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(VISITOR.fg) },
    { file: 'primaryLogo', w: 30, h: 30, paint: logo(VISITOR.fg) },
    { file: 'artwork', w: 358, h: 448, paint: visitorPoster },
    { file: 'thumbnail', w: 90, h: 90, paint: visitorThumb },
  ],
  'starter-id-card': [
    { file: 'icon', w: 38, h: 38, paint: icon(ID.bg, ID.fg) },
    { file: 'logo', w: 50, h: 50, paint: logo(ID.fg) },
    { file: 'thumbnail', w: 90, h: 90, paint: idThumb },
  ],
};

const STALE = ['', '@2x', '@3x'].flatMap((x) =>
  ['icon', 'logo', 'primaryLogo', 'secondaryLogo', 'thumbnail', 'strip', 'artwork', 'background', 'footer'].map(
    (f) => `${f}${x}.png`,
  ),
);

/** The Google logo (660 px) and thumbnail (1860 px, the hero) are the Apple painters rendered larger. */
const GOOGLE = new Set(['starter-multi-day-pass', 'starter-hotel-stay', 'starter-credential', 'starter-staff-badge', 'starter-visitor-pass']);
function googleArt(dir: string, slots: Slot[]): void {
  const target = join(dir, 'wallets', 'google');
  mkdirSync(target, { recursive: true });
  const big = (slot: Slot, px: number, file: string) =>
    writeFileSync(join(target, file), png(px, px, 1, (x, y) => slot.paint((x * slot.w) / px, (y * slot.h) / px, slot.w, slot.h, px / slot.w)));
  const logoSlot = slots.find((s) => s.file === 'logo') as Slot;
  big(logoSlot, 660, 'logo.png');
  const hero = slots.find((s) => s.file === 'thumbnail');
  if (hero) big(hero, 1860, 'thumbnail.png');
}

const out = process.argv[2] ?? join(import.meta.dirname, '..');
const only = process.argv[3];
for (const [slug, slots] of Object.entries(BLUEPRINTS)) {
  if (only && slug !== only) continue;
  const dir = join(out, slug);
  mkdirSync(dir, { recursive: true });
  for (const name of STALE) rmSync(join(dir, name), { force: true });
  for (const slot of slots)
    for (const scale of [2, 3]) {
      const file = join(dir, `${slot.file}@${scale}x.png`);
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, png(slot.w, slot.h, scale, slot.paint));
    }
  console.log(slug, slots.length * 2, 'files');
  if (GOOGLE.has(slug)) googleArt(dir, slots);
}
