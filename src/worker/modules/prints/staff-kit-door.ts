import { Duplex, PDFDocument, PrintScaling } from 'pdf-lib';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import { type DoorInput, doorPage1 } from './staff-kit-door-p1.ts';
import { doorPage2 } from './staff-kit-door-p2.ts';
import { drawItems } from './staff-kit-draw.ts';
import { pictures } from './staff-kit-image.ts';
import { KitPage } from './staff-kit-model.ts';
import { gridOf, KIT_PAPER_MM, type KitPaperId } from './staff-kit-tokens.ts';

export interface DoorRender {
  paper: KitPaperId;
  copies: number;
  greyscale: boolean;
}

/** The two laid-out pages of a Door guide, measured with the real pen. `pages[i].items` is what the layout snapshot reads. */
export function layoutDoorGuide(
  pen: Pen,
  paper: KitPaperId,
  input: DoorInput,
): { pages: KitPage[]; ends: number[] } {
  const g = gridOf(paper);
  const blank = () => new KitPage(pen, KIT_PAPER_MM[paper]);
  const p1 = blank();
  const e1 = doorPage1(p1, g, input, 2, blank);
  const p2 = blank();
  const e2 = doorPage2(p2, g, input, 2, blank);
  return { pages: [p1, p2], ends: [e1, e2] };
}

/** Renders the Door guide: two pages per copy, at the org's paper size, as one PDF. */
export async function renderDoorGuide(
  assets: AssetSource,
  input: DoorInput,
  opts: DoorRender,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const size = KIT_PAPER_MM[opts.paper];
  const state = { lossy: false };
  // Fonts embed once; a scratch page gives the layout pass a pen to measure with.
  const probe = await embedFonts(doc, assets, true);
  const scratch = doc.addPage([size.w * PT, size.h * PT]);
  const { pages } = layoutDoorGuide(
    new Pen(scratch, probe, opts.greyscale, state, size.h),
    opts.paper,
    input,
  );
  doc.removePage(0);
  const pics = pictures(doc, opts.greyscale);
  for (let c = 0; c < Math.max(1, opts.copies); c++) {
    for (const p of pages) {
      const page = doc.addPage([size.w * PT, size.h * PT]);
      drawItems(new Pen(page, probe, opts.greyscale, state, size.h), p.items, pics);
    }
  }
  doc.setTitle(`${input.meta.orgName} Door guide`);
  doc.setProducer('PassBook');
  const prefs = doc.catalog.getOrCreateViewerPreferences();
  prefs.setPrintScaling(PrintScaling.None);
  prefs.setPickTrayByPDFSize(true);
  prefs.setDuplex(Duplex.Simplex);
  return doc.save();
}
