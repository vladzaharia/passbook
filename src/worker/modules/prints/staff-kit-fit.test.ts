import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { TrainingModuleId } from '../../../shared/contracts/scan-practice.ts';
import { GUIDE_SITUATION_COPY } from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { MODULE_GROUP, MODULES } from '../../../shared/staff-training/modules.ts';
import {
  ALL_TRAINING_ICONS,
  GUIDE_SITUATION_ICONS,
  GUIDE_SITUATION_IDS,
  POCKET_ROWS,
  ROLE_CARD_ROW_ICONS,
} from '../../../shared/staff-training/situations.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import { layoutDoorGuide } from './staff-kit-door.ts';
import { orgFit } from './staff-kit-door-accept.ts';
import { pickSituations, situationRows } from './staff-kit-door-p2.ts';
import { doorInput, worst } from './staff-kit-fixtures.ts';
import { contentBottom, footer } from './staff-kit-furniture.ts';
import { iconArt } from './staff-kit-icons.ts';
import { type KitItem, KitPage } from './staff-kit-model.ts';
import { gridOf, KIT_PAPER_MM, pt, typeStyle } from './staff-kit-tokens.ts';

type Box = { x0: number; y0: number; x1: number; y1: number };

async function penFor() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const page = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return new Pen(page, fonts, false, { lossy: false }, dim.h);
}

function extent(pen: Pen, i: KitItem): Box | null {
  switch (i.k) {
    case 'rect':
      return { x0: i.box.x, y0: i.box.y, x1: i.box.x + i.box.w, y1: i.box.y + i.box.h };
    case 'text': {
      const w = pen.measure(i.text, i.st);
      const x0 =
        i.align === 'right' && i.boxW
          ? i.x + i.boxW - w
          : i.align === 'center' && i.boxW
            ? i.x + (i.boxW - w) / 2
            : i.x;
      return { x0, y0: i.y, x1: x0 + w, y1: i.y + pen.lineHeight(i.st) };
    }
    case 'line':
      return {
        x0: Math.min(i.x1, i.x2),
        y0: Math.min(i.y1, i.y2),
        x1: Math.max(i.x1, i.x2),
        y1: Math.max(i.y1, i.y2),
      };
    case 'poly': {
      const xs = i.pts.map((p) => p[0]);
      const ys = i.pts.map((p) => p[1]);
      return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    }
    case 'icon':
      return { x0: i.x, y0: i.y, x1: i.x + i.size, y1: i.y + i.size };
    default:
      return null;
  }
}

const TOL = 0.2;
const overlaps = (a: Box, b: Box) =>
  a.x0 < b.x1 - TOL && b.x0 < a.x1 - TOL && a.y0 < b.y1 - TOL && b.y0 < a.y1 - TOL;

describe('door guide fit at the worst case', () => {
  it.each([
    ['max', 'standard'],
    ['max', 'large'],
    ['typical', 'standard'],
  ] as const)(
    '%s load, %s size: every item inside the live area, no text over text or icons',
    async (load, size) => {
      const pen = await penFor();
      const input = doorInput(load, size);
      const { pages } = layoutDoorGuide(pen, 'letter', input);
      const g = gridOf('letter');
      const probe = new KitPage(pen, KIT_PAPER_MM.letter);
      footer(probe, g, input.meta, 1, 2);
      const footN = probe.items.length;
      for (const [n, p] of pages.entries()) {
        const body = p.items.slice(0, p.items.length - footN);
        const boxes = body.flatMap((i) => {
          const b = extent(pen, i);
          return b ? [{ i, b }] : [];
        });
        for (const { i, b } of boxes) {
          const where = `page ${n + 1} ${i.k} ${i.k === 'text' ? i.text : ''}`;
          expect(b.x0, where).toBeGreaterThanOrEqual(g.x - 0.01);
          expect(b.x1, where).toBeLessThanOrEqual(g.x + g.w + 0.01);
          expect(b.y1, where).toBeLessThanOrEqual(contentBottom(g) + 0.01);
        }
        const texts = boxes.filter((x) => x.i.k === 'text');
        const marks = boxes.filter((x) => x.i.k === 'text' || x.i.k === 'icon');
        for (const t of texts)
          for (const m of marks) {
            if (t === m) continue;
            const name = (x: typeof t) => (x.i.k === 'text' ? x.i.text : x.i.k);
            expect(overlaps(t.b, m.b), `page ${n + 1}: "${name(t)}" over "${name(m)}"`).toBe(false);
          }
        for (const { i } of texts)
          if (i.k === 'text') expect(i.st.size, i.text).toBeGreaterThanOrEqual(pt(7.5) - 0.001);
      }
    },
  );

  it('prints every approver and situation or names it in a "+n more" line', async () => {
    const pen = await penFor();
    const input = doorInput('max', 'large');
    const all = layoutDoorGuide(pen, 'letter', input)
      .pages.flatMap((p) => p.items.flatMap((i) => (i.k === 'text' ? [i.text] : [])))
      .join(' ');
    const named = input.approvers.filter((a) => all.includes(a.name.slice(0, 12))).length;
    expect(named).toBeGreaterThan(0);
    if (named < input.approvers.length)
      expect(all).toContain(`+${input.approvers.length - named} more`);
    for (const r of situationRows(input.modules)) expect(all).toContain(r.title);
  });
});

describe('door guide with every module on', () => {
  it.each(['standard', 'large'] as const)('%s size: fits both pages', async (size) => {
    const pen = await penFor();
    const g = gridOf('letter');
    const { pages } = layoutDoorGuide(pen, 'letter', doorInput('all', size));
    expect(pages).toHaveLength(2);
    for (const p of pages)
      for (const i of p.items) {
        const b = extent(pen, i);
        if (b && i.k !== 'rect') expect(b.y1).toBeLessThanOrEqual(g.y + g.h + 0.01);
      }
  });

  const titleOf = (m: TrainingModuleId) => MODULE_COPY[m].guide?.title;

  it('prints the code kinds, Greenlight modes, Call manager line and typed pass code', async () => {
    const pen = await penFor();
    const input = doorInput('all', 'standard');
    expect(input.modules).toHaveLength(17);
    const text = layoutDoorGuide(pen, 'letter', input)
      .pages.flatMap((p) => p.items.flatMap((i) => (i.k === 'text' ? [i.text] : [])))
      .join(' ');
    expect(text).toContain('Codes: LiveCode, TrueTag, Basic tag, pass code and PassPrint code.');
    expect(text).toContain('BadgeIn, Remote or PIN');
    expect(text).toContain('Stuck? Tap Call manager.');
    expect(text).toContain('Then type the pass code');
  });

  it('ranks the core four, then the modules in module order, then the generic rows, then the Other group', () => {
    const ids = ['marquee', 'house_rules', 'livecode', 'counter', 'tags', 'pickup'] as const;
    const titles = situationRows([...ids]).map((r) => r.title);
    const core = ['no_phone', 'wont_scan', 'email_no_code', 'voided'] as const;
    const generic = GUIDE_SITUATION_IDS.filter(
      (id) => !(core as readonly string[]).includes(id) && id !== 'lost_tag',
    ).map((id) => GUIDE_SITUATION_COPY[id].title);
    const inOrder = MODULES.map((m) => m.id).filter((id) => ids.includes(id as never));
    const pick = (other: boolean) =>
      inOrder
        .filter((m) => (MODULE_GROUP[m] === 'other') === other)
        .flatMap((m) => titleOf(m) ?? []);
    const want = [
      ...core.map((id) => GUIDE_SITUATION_COPY[id].title),
      ...pick(false),
      ...generic,
      ...pick(true),
    ];
    expect(titles).toEqual([...new Set(want)]);
    expect(titles).not.toContain(GUIDE_SITUATION_COPY.lost_tag.title);
  });

  it('prints every enabled module situation on page 2 at typical text lengths', async () => {
    const pen = await penFor();
    const input = doorInput('all-typical', 'standard');
    const text = layoutDoorGuide(pen, 'letter', input)
      .pages[1]?.items.flatMap((i) => (i.k === 'text' ? [i.text] : []))
      .join(' ');
    const printed = text?.split('more:')[0] ?? '';
    // The Other group ranks last by design, so counter, pickup and house rules may be in "+n more".
    for (const m of input.modules.filter((x) => MODULE_GROUP[x] !== 'other')) {
      const t = titleOf(m);
      if (t) expect(printed, `${m}: ${t}`).toContain(t);
    }
  });

  it('keeps the typed variant off when the pass code is not accepted', () => {
    const rows = situationRows([], ['live']);
    expect(rows.map((r) => r.body).join(' ')).not.toContain('type the pass code');
  });
});

describe('org name on the accepted-pass cards', () => {
  const w = 40.64 - 6;

  it('wraps a 44-character name at 7.5 pt or more without an ellipsis', async () => {
    const pen = await penFor();
    const fit = orgFit(pen, worst('Northwind', 44), w);
    expect(fit.st.size).toBeGreaterThanOrEqual(pt(7.5) - 0.001);
    expect(fit.lines.join(' ')).not.toContain('…');
    expect(fit.lines.length).toBeGreaterThan(1);
  });

  it('keeps a short name on one line at the caption size', async () => {
    const pen = await penFor();
    const fit = orgFit(pen, 'Northwind', w);
    expect(fit.lines).toEqual(['Northwind']);
    expect(fit.st.size).toBeCloseTo(pt(8.5));
  });

  it('ends an absurd name with an ellipsis, still at the floor', async () => {
    const pen = await penFor();
    const fit = orgFit(pen, worst('Northwind', 200), w);
    expect(fit.st.size).toBeCloseTo(pt(7.5));
    expect(fit.lines).toHaveLength(3);
    expect(fit.lines[2]).toMatch(/…$/);
  });
});

describe('worst-case text', () => {
  it('ends on a whole word and wraps to a trailing ellipsis past two lines', async () => {
    const text = worst('Northwind', 120);
    expect(text).toMatch(/(Northwind|Westbrook|Harbourside|Community)$/);
    const pen = await penFor();
    const st = typeStyle('body');
    const lines = pen.wrap(worst('Back at', 400), 60, st, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
  });
});

describe('training icons on the print', () => {
  it('every icon name a guide or card draws has art of its own', () => {
    const lost = iconArt('no-such-icon');
    const names = new Set([
      ...ALL_TRAINING_ICONS,
      ...Object.values(POCKET_ROWS).map((r) => r.icon),
      ...Object.values(ROLE_CARD_ROW_ICONS),
      ...Object.values(GUIDE_SITUATION_ICONS),
      ...MODULES.flatMap((m) => m.guideIcon ?? []),
    ]);
    for (const n of names) expect(iconArt(n), n).not.toEqual(lost);
  });
});

describe('situation cut', () => {
  it('drops from the end and names what it drops', () => {
    const all = situationRows(['ins_outs', 'wrong_door', 'groups', 'capacity']);
    const { rows, dropped } = pickSituations(all, 6);
    expect(rows.map((r) => r.title)).toEqual(all.slice(0, 6).map((r) => r.title));
    expect(dropped).toEqual(all.slice(6).map((r) => r.title));
    expect(dropped.length).toBeGreaterThan(0);
  });

  it('keeps the core four ahead of every module row', () => {
    const all = situationRows(['ins_outs', 'capacity']);
    const { rows } = pickSituations(all, 4);
    const core = (['no_phone', 'wont_scan', 'email_no_code', 'voided'] as const).map(
      (id) => GUIDE_SITUATION_COPY[id].title,
    );
    expect(rows.map((r) => r.title)).toEqual(core);
  });
});
