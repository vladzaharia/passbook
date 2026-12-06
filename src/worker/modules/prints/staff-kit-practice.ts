import { Duplex, PDFDocument, PrintScaling } from 'pdf-lib';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import { drawItems } from './staff-kit-draw.ts';
import { pictures } from './staff-kit-image.ts';
import { KitPage } from './staff-kit-model.ts';
import { askPage, asksForHelp } from './staff-kit-practice-ask.ts';
import { closePage } from './staff-kit-practice-close.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { doorsPage } from './staff-kit-practice-doors.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import { Flow } from './staff-kit-practice-flow.ts';
import { compactForms, formsPage } from './staff-kit-practice-forms.ts';
import { guestsPage } from './staff-kit-practice-guests.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { acceptedPage } from './staff-kit-practice-meet-accepted.ts';
import { codesPage } from './staff-kit-practice-meet-codes.ts';
import { coloursPage } from './staff-kit-practice-meet-colours.ts';
import { coverPage, type PackParts } from './staff-kit-practice-meet-cover.ts';
import { runSheet } from './staff-kit-practice-meet-run.ts';
import { screensPage } from './staff-kit-practice-meet-screens.ts';
import { signInPage } from './staff-kit-practice-meet-signin.ts';
import { morePage } from './staff-kit-practice-more.ts';
import { offlinePage } from './staff-kit-practice-offline.ts';
import { pocketPage } from './staff-kit-practice-pocket.ts';
import { roundName, roundsOn } from './staff-kit-practice-rounds.ts';
import { redPage, sayPage } from './staff-kit-practice-says.ts';
import { drillPage } from './staff-kit-practice-situations.ts';
import { roundPage } from './staff-kit-practice-steps.ts';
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
  for (const r of roundsOn(input)) roundPage(f, input, r);
  if (scanner) morePage(f, input);
  const rehearse: [number, number] = [rehearseFrom, f.pages.length];
  let real: [number, number] | null = null;
  let wrong: [number, number] | null = null;
  let drill: number | null = null;
  if (scanner) {
    const from = f.pages.length + 1;
    sayPage(f, input);
    redPage(f, input);
    if (asksForHelp(input)) askPage(f, input);
    if (input.lobby) guestsPage(f, input);
    real = [from, f.pages.length];
  }
  const wrongFrom = f.pages.length + 1;
  offlinePage(f, input);
  if (scanner) {
    drill = f.pages.length + 1;
    drillPage(f, input);
  }
  wrong = [wrongFrom, f.pages.length];
  const curtain = f.pages.length + 1;
  closePage(f);
  doorsPage(f, input);
  pocketPage(f, input);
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
    curtain,
    role: {
      desk: startOf(roundName('desk')),
      manager: startOf(roundName('approval')),
      lobby: startOf(roundName('kiosk')),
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
