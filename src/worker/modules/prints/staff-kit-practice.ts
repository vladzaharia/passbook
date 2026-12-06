import { Duplex, PDFDocument, PrintScaling } from 'pdf-lib';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import { drawItems } from './staff-kit-draw.ts';
import { pictures } from './staff-kit-image.ts';
import { KitPage } from './staff-kit-model.ts';
import { Flow } from './staff-kit-practice-flow.ts';
import { compactForms, formsPage } from './staff-kit-practice-forms.ts';
import { briefingPage, coverPage } from './staff-kit-practice-front.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { morePage } from './staff-kit-practice-more.ts';
import { roundsOn } from './staff-kit-practice-rounds.ts';
import { redPage, sayPages } from './staff-kit-practice-say.ts';
import { drillPage } from './staff-kit-practice-situations.ts';
import { roundPage } from './staff-kit-practice-steps.ts';
import { gridOf, KIT_PAPER_MM, type KitPaperId } from './staff-kit-tokens.ts';

/** Above this many pages the forms pages go compact. */
export const COMPACT_ABOVE = 12;

function build(pen: Pen, paper: KitPaperId, input: PracticeInput, compact: boolean): Flow {
  const g = gridOf(paper);
  const f = new Flow(g, input.door.meta, () => new KitPage(pen, KIT_PAPER_MM[paper]), input.title);
  const cover = f.reserveCover();
  const scanner = input.door.setup.roles.includes('scanner');
  briefingPage(f, input);
  for (const r of roundsOn(input)) roundPage(f, input, r);
  if (scanner) morePage(f, input);
  if (compact) compactForms(f, input);
  else for (const [i, t] of input.templates.entries()) formsPage(f, t, input, i === 0);
  if (scanner) {
    sayPages(f, input);
    redPage(f, input);
    drillPage(f, input);
  }
  coverPage(cover, f, input, f.sections);
  f.finish();
  return f;
}

/** The laid-out pages of a Practice pack, measured with the real pen. Compact forms when the pack runs long. */
export function layoutPracticePack(pen: Pen, paper: KitPaperId, input: PracticeInput): Flow {
  const full = build(pen, paper, input, false);
  return full.pages.length > COMPACT_ABOVE ? build(pen, paper, input, true) : full;
}

/** Renders the Practice pack as one PDF at the org's paper size. */
export async function renderPracticePack(
  assets: AssetSource,
  input: PracticeInput,
  opts: { greyscale: boolean },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const size = KIT_PAPER_MM[input.paper];
  const state = { lossy: false };
  const probe = await embedFonts(doc, assets, true);
  const scratch = doc.addPage([size.w * PT, size.h * PT]);
  const { pages } = layoutPracticePack(
    new Pen(scratch, probe, opts.greyscale, state, size.h),
    input.paper,
    input,
  );
  doc.removePage(0);
  const pics = pictures(doc, opts.greyscale);
  for (const p of pages) {
    const page = doc.addPage([size.w * PT, size.h * PT]);
    drawItems(new Pen(page, probe, opts.greyscale, state, size.h), p.items, pics);
  }
  doc.setTitle(input.title);
  doc.setProducer('PassBook');
  const prefs = doc.catalog.getOrCreateViewerPreferences();
  prefs.setPrintScaling(PrintScaling.None);
  prefs.setPickTrayByPDFSize(true);
  prefs.setDuplex(Duplex.Simplex);
  return doc.save();
}
