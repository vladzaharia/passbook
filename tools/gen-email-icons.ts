// Writes public/email/{plans,rows,brands}/<id>-{2x,3x}.png from the generated icon set, for emails that cannot
// carry inline svg. Run via `npm run gen:email-icons` on purpose, after src/generated/plan-icons.ts changes;
// the PNGs are committed. Icons show at 32 px, so the files are 64 and 96 px.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BRAND_IDS, BRAND_MARKS } from '../src/generated/brand-marks.ts';
import { PLAN_ICONS, ROW_ICONS } from '../src/generated/plan-icons.ts';
import { EMAIL_TOKENS } from '../src/generated/resolved-tokens.ts';
import {
  EMAIL_BRAND_EXCLUDED,
  EMAIL_BRAND_ICON,
  EMAIL_MARK,
  EMAIL_SCHEMES,
  markPath,
} from '../src/shared/email-art.ts';
import { ROW_BRAND } from '../src/shared/row-brands.ts';

const SHOWN = 32;
const root = resolve(import.meta.dirname, '..');

async function write(dir: string, id: string, svg: string, shown = SHOWN) {
  for (const density of [2, 3] as const) {
    const png = await sharp(Buffer.from(svg), { density: 72 * density })
      .resize(shown * density, shown * density)
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(resolve(dir, `${id}-${density}x.png`), png);
  }
}

for (const [kind, icons] of [
  ['plans', PLAN_ICONS],
  ['rows', ROW_ICONS],
] as const) {
  const dir = resolve(root, 'public/email', kind);
  mkdirSync(dir, { recursive: true });
  // A row that is a feature brand uses public/email/brands (rowIconPath), not a second copy here.
  for (const [id, icon] of Object.entries(icons))
    if (!(kind === 'rows' && id in ROW_BRAND)) await write(dir, id, icon.svg);
}

// Feature brands' ticket icons (assets/brands via src/generated/brand-marks), in their own foil.
const brandsDir = resolve(root, 'public/email/brands');
mkdirSync(brandsDir, { recursive: true });
for (const id of BRAND_IDS) {
  if (EMAIL_BRAND_EXCLUDED.includes(id)) continue;
  const { ticket } = BRAND_MARKS[id];
  if (ticket) await write(brandsDir, id, ticket, EMAIL_BRAND_ICON.size);
}

// The PassBook mark (src/web/ui/layout/brand-mark.tsx) in a scheme's muted ink and foil, for the mark-only footer.
const markSvg = (t: Record<'muted' | 'foil1' | 'foil2' | 'foil3', string>) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="${t.muted}" stroke-width="2" stroke-linecap="round"><svg y="-3" width="20" height="10" viewBox="0 -3 20 10" overflow="hidden"><g transform="rotate(-18 6 10)"><rect x="3" y="1" width="6" height="9" rx="1.25" fill="${t.foil1}" stroke="none"/></g><g transform="rotate(18 14 10)"><rect x="11" y="1" width="6" height="9" rx="1.25" fill="${t.foil3}" stroke="none"/></g><rect x="7" width="6" height="9" rx="1.25" fill="${t.foil2}" stroke="none"/></svg><rect x="1" y="7" width="18" height="12" rx="3.5"/><circle cx="7" cy="12.5" r="1.5" fill="${t.muted}" stroke="none"/><circle cx="13" cy="12.5" r="1.5" fill="${t.muted}" stroke="none"/><path d="M8 15.25q2 1.5 4 0" stroke-width="1.5"/></svg>`;

mkdirSync(resolve(root, 'public/email/mark'), { recursive: true });
for (const scheme of EMAIL_SCHEMES) {
  for (const density of [2, 3] as const) {
    const png = await sharp(Buffer.from(markSvg(EMAIL_TOKENS[scheme])), {
      density: 72 * density * 4,
    })
      .resize(EMAIL_MARK.size * density, EMAIL_MARK.size * density)
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(resolve(root, `public${markPath(scheme, density)}`), png);
  }
}
