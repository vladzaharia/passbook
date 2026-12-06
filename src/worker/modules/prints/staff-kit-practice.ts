import { Duplex, PDFDocument, PrintScaling } from 'pdf-lib';
import { ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import { drawItems } from './staff-kit-draw.ts';
import { pictures } from './staff-kit-image.ts';
import { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import { Flow } from './staff-kit-practice-flow.ts';
import { compactForms, formsPage } from './staff-kit-practice-forms.ts';
import { drillPage } from './staff-kit-practice-front.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { acceptedPage, codesPage } from './staff-kit-practice-meet-codes.ts';
import { coverPage, type PackParts, runSheet } from './staff-kit-practice-meet-cover.ts';
import { coloursPage, screensPage, signInPage } from './staff-kit-practice-meet-rule.ts';
import { round, roundsOn } from './staff-kit-practice-rounds.ts';
import { redPage, sayPages } from './staff-kit-practice-say.ts';
import { gridOf, KIT_PAPER_MM, type KitPaperId } from './staff-kit-tokens.ts';

/** Above this many templates the forms pages go compact (02-content §2.3 H). */
export const COMPACT_ABOVE = 4;

function build(pen: Pen, paper: KitPaperId, input: PracticeInput, compact: boolean): Flow {
  const g = gridOf(paper);
  const f = new Flow(g, input.door.meta, () => new KitPage(pen, KIT_PAPER_MM[paper]), input.title);
  const cover = f.reserveCover();
  const facts = factsOf(input);
  const scanner = facts.scanner;
  f.start(MEET_COPY.run.title, true, MEET_COPY.part.meet);
  const run = f.mark();
  const meetFrom = f.pages.length + 1;
  coloursPage(f, input);
  screensPage(f, input);
  if (facts.pin || facts.badge || facts.stepUp) signInPage(f, input);
  codesPage(f, input);
  acceptedPage(f, input);
  if (compact) compactForms(f, input);
  else for (const [i, t] of input.templates.entries()) formsPage(f, t, input, i === 0);
  const meet: [number, number] = [meetFrom, f.pages.length];
  const rehearseFrom = f.pages.length + 1;
  for (const r of roundsOn(input)) round(f, input, r);
  const rehearse: [number, number] = [rehearseFrom, f.pages.length];
  let real: [number, number] | null = null;
  let wrong: [number, number] | null = null;
  let drill: number | null = null;
  if (scanner) {
    const from = f.pages.length + 1;
    sayPages(f, input);
    redPage(f, input);
    real = [from, f.pages.length];
    drill = f.pages.length + 1;
    drillPage(f);
    wrong = [drill, f.pages.length];
  }
  const startOf = (name: string): number | undefined => {
    const s = f.sections.find((x) => x.name.startsWith(name));
    const first = s?.pages[0];
    return first ? f.pages.indexOf(first) + 1 : undefined;
  };
  const parts: PackParts = {
    meet,
    rehearse,
    real,
    wrong,
    curtain: null,
    role: {
      desk: startOf(ROUND_COPY.desk.name),
      manager: startOf(ROUND_COPY.approval.name),
      lobby: startOf(ROUND_COPY.kiosk.name),
    },
    drill,
  };
  f.at(run, () => runSheet(f, input, parts));
  coverPage(cover, f, input, parts);
  f.finish();
  return f;
}

/** The laid-out pages of a Practice pack, measured with the real pen. Compact forms when the pack runs long. */
export function layoutPracticePack(pen: Pen, paper: KitPaperId, input: PracticeInput): Flow {
  return build(pen, paper, input, input.templates.length > COMPACT_ABOVE);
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
