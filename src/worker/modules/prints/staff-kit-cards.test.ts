import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { cardsInput, lobbyInput } from './staff-kit-cards-fixtures.ts';
import { weekLines } from './staff-kit-cards-hours.ts';
import { examplesOf } from './staff-kit-cards-rows.ts';
import { iconArt } from './staff-kit-icons.ts';
import { BLOCK_ICON, LOBBY_FACE, layoutLobbyCard } from './staff-kit-lobby.ts';
import type { KitItem, KitPage } from './staff-kit-model.ts';
import { layoutPocketCards, PIECE, PIECE_GAP } from './staff-kit-pocket.ts';
import { drawBack, drawFront } from './staff-kit-pocket-face.ts';
import { type CardStock, FACE, INSET, SLOT } from './staff-kit-pocket-ui.ts';
import { KIT_PAPER_MM, pt } from './staff-kit-tokens.ts';

async function pen() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const page = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return new Pen(page, fonts, false, { lossy: false }, dim.h);
}

const textsOf = (items: readonly KitItem[]) =>
  items.flatMap((i) => (i.k === 'text' ? [i.text] : []));
const iconsOf = (items: readonly KitItem[]) =>
  items.flatMap((i) => (i.k === 'icon' ? [i.name] : []));

/** x, y, right and bottom of every item that puts ink down. */
function boundsOf(p: Pen, items: readonly KitItem[]) {
  return items.map((i) => {
    switch (i.k) {
      case 'rect':
        return { x: i.box.x, y: i.box.y, r: i.box.x + i.box.w, b: i.box.y + i.box.h, i };
      case 'text': {
        const w = p.measure(i.text, i.st);
        const bw = i.boxW ?? w;
        const x =
          i.align === 'center' ? i.x + (bw - w) / 2 : i.align === 'right' ? i.x + bw - w : i.x;
        return { x, y: i.y, r: x + w, b: i.y + p.lineHeight(i.st), i };
      }
      case 'line':
        return {
          x: Math.min(i.x1, i.x2),
          y: Math.min(i.y1, i.y2),
          r: Math.max(i.x1, i.x2),
          b: Math.max(i.y1, i.y2),
          i,
        };
      case 'poly': {
        const xs = i.pts.map((q) => q[0]);
        const ys = i.pts.map((q) => q[1]);
        return {
          x: Math.min(...xs),
          y: Math.min(...ys),
          r: Math.max(...xs),
          b: Math.max(...ys),
          i,
        };
      }
      case 'icon':
        return { x: i.x, y: i.y, r: i.x + i.size, b: i.y + i.size, i };
      default:
        return { x: 0, y: 0, r: 0, b: 0, i };
    }
  });
}

describe('pocket card faces', () => {
  const draw = async (stock: CardStock, load: 'typical' | 'max') => {
    const { KitPage: Page } = await import('./staff-kit-model.ts');
    const p = await pen();
    const input = cardsInput(stock, load);
    const out: { role: string; side: string; page: KitPage }[] = [];
    for (const c of input.cards) {
      const front = new Page(p, FACE[stock]);
      drawFront(front, stock, input.meta, c);
      const back = new Page(p, FACE[stock]);
      drawBack(back, stock, input.meta, c);
      out.push(
        { role: c.role, side: 'front', page: front },
        { role: c.role, side: 'back', page: back },
      );
    }
    return { p, out, input };
  };

  it.each([
    ['badge_insert', 'typical'],
    ['badge_insert', 'max'],
    ['cr80', 'typical'],
    ['cr80', 'max'],
  ] as const)(
    '%s, %s load: ink stays 0.125 in inside the trim and clear of the slot',
    async (stock, load) => {
      const { p, out } = await draw(stock, load);
      const f = FACE[stock];
      const top = stock === 'badge_insert' ? SLOT : INSET;
      for (const { role, side, page } of out)
        for (const b of boundsOf(p, page.items)) {
          const where = `${role} ${side} ${b.i.k}`;
          expect(b.x, where).toBeGreaterThanOrEqual(INSET - 0.01);
          expect(b.r, where).toBeLessThanOrEqual(f.w - INSET + 0.01);
          expect(b.y, where).toBeGreaterThanOrEqual(top - 0.01);
          expect(b.b, where).toBeLessThanOrEqual(f.h - INSET + 0.01);
        }
    },
  );

  it('prints no codes, PIN values, practice names, sounds or buddy', async () => {
    for (const stock of ['badge_insert', 'cr80'] as const) {
      const { out } = await draw(stock, 'typical');
      const all = out.flatMap((o) => textsOf(o.page.items)).filter((t) => !/Printed /.test(t));
      for (const t of all) {
        expect(t).not.toMatch(/\b\d{4,}\b/);
        expect(t).not.toMatch(/practice|rehears|sound|beep|chime|buddy|PIN \d/i);
        expect(t).not.toMatch(/[{}]/);
      }
    }
  });

  it('names the device the Lobby, never the Kiosk or Customer', async () => {
    const { out } = await draw('badge_insert', 'typical');
    const all = out.flatMap((o) => textsOf(o.page.items)).join('\n');
    expect(all).toContain(CARD_COPY.role.kiosk);
    expect(all).not.toMatch(/kiosk|customer/i);
    expect(all).toContain(CARD_COPY.namePlaceholder);
  });

  it('puts at most six rows on a back and replaces at most two with house rules', async () => {
    const p = await pen();
    const input = cardsInput('badge_insert', 'typical', {
      scanner: ['no_phone', 'family', 'wont_scan'],
    });
    for (const c of input.cards) expect(c.back.length).toBeLessThanOrEqual(6);
    const scanner = input.cards.find((c) => c.role === 'scanner');
    expect(scanner?.back.filter((r) => r.title === CARD_COPY.houseRule).length).toBeLessThanOrEqual(
      2,
    );
    expect(p).toBeDefined();
  });

  it('keeps examples on the badge insert Scanner front only; the CR80 front has none and a three-row back', async () => {
    const insert = cardsInput('badge_insert').cards.find((c) => c.role === 'scanner');
    const cr80 = cardsInput('cr80').cards.find((c) => c.role === 'scanner');
    expect(insert?.front.some((r) => r.examples.length > 0)).toBe(true);
    expect(cr80?.front.every((r) => r.examples.length === 0)).toBe(true);
    const { out } = await draw('cr80', 'max');
    const text = out
      .filter((o) => o.side === 'front')
      .flatMap((o) => textsOf(o.page.items))
      .join('\n');
    for (const e of examplesOf('red', [])) expect(text).not.toContain(e);
    for (const c of cardsInput('cr80', 'max').cards) expect(c.back.length).toBeLessThanOrEqual(3);
    const back = out.find((o) => o.role === 'manager' && o.side === 'back');
    const t = textsOf(back?.page.items ?? []);
    expect(t).toEqual(
      expect.arrayContaining([
        CARD_COPY.managerTonight,
        CARD_COPY.reachBy,
        CARD_COPY.secondManager,
      ]),
    );
  });

  it('uses only icons the print set carries and no glyph the font lacks', async () => {
    const lost = iconArt('no-such-icon');
    const { out } = await draw('badge_insert', 'typical');
    for (const o of out) {
      for (const name of iconsOf(o.page.items))
        expect(iconArt(name), `${o.role} ${name}`).not.toEqual(lost);
      expect(textsOf(o.page.items).join('\n')).not.toMatch(/\u2318/);
    }
  });

  it('never prints a cut rule on the CR80 front', async () => {
    const { out } = await draw('cr80', 'typical');
    for (const o of out) {
      const cut = textsOf(o.page.items).filter(
        (t) => t.endsWith('\u2026') && !t.includes('Northwind'),
      );
      expect(cut, o.role).toEqual([]);
    }
  });

  it('carries the org name, accent and initial of each org', async () => {
    const input = cardsInput('badge_insert');
    const p = await pen();
    const { KitPage: Page } = await import('./staff-kit-model.ts');
    for (const [name, accent] of [
      ['Northwind Fitness', '#0f766e'],
      ['Acme Yoga', '#be185d'],
    ] as const) {
      const page = new Page(p, FACE.badge_insert);
      const c = input.cards[0];
      if (!c) throw new Error('no card');
      drawFront(page, 'badge_insert', { ...input.meta, orgName: name, accent }, c);
      expect(textsOf(page.items)).toContain(name);
      expect(textsOf(page.items)).toContain(name[0]);
      expect(page.items.some((i) => i.k === 'rect' && i.fill === accent)).toBe(true);
    }
  });
});

describe('pocket card sheet', () => {
  it('lays two 6 x 4 in pieces on Letter with 1.25 in margins, 0.5 in between and marks in the margins', async () => {
    const p = await pen();
    const sheets = layoutPocketCards(p, cardsInput('badge_insert'));
    expect(sheets).toHaveLength(2);
    const x = (215.9 - PIECE.w) / 2;
    const y0 = (279.4 - (2 * PIECE.h + PIECE_GAP)) / 2;
    expect(x).toBeCloseTo(31.75, 2);
    expect(y0).toBeCloseTo(31.75, 2);
    expect(PIECE).toEqual({ w: 152.4, h: 101.6 });
    const pieces = [0, 1].map((i) => ({ x, y: y0 + i * (PIECE.h + PIECE_GAP) }));
    const inside = (px: number, py: number) =>
      pieces.some(
        (q) =>
          px > q.x + 0.001 &&
          px < q.x + PIECE.w - 0.001 &&
          py > q.y + 0.001 &&
          py < q.y + PIECE.h - 0.001,
      );
    const marks = (sheets[0]?.items ?? []).filter((i) => i.k === 'line' && i.w === pt(0.25));
    expect(marks.length).toBeGreaterThan(8);
    const seen = new Set<string>();
    for (const m of marks) {
      if (m.k !== 'line') continue;
      expect(inside(m.x1, m.y1) || inside(m.x2, m.y2)).toBe(false);
      expect(Math.hypot(m.x2 - m.x1, m.y2 - m.y1)).toBeCloseTo(6.35, 2);
      const key = [m.x1, m.y1, m.x2, m.y2].map((n) => n.toFixed(2)).join();
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    expect(marks.some((m) => m.k === 'line' && m.dash)).toBe(true);
  });

  it('renders each CR80 card as a front and a back page at 3.375 x 2.125 in', async () => {
    const pages = layoutPocketCards(await pen(), cardsInput('cr80'));
    expect(pages).toHaveLength(8);
    for (const pg of pages) expect(pg.size).toEqual(FACE.cr80);
  });
});

describe('Lobby card', () => {
  it('is half-Letter landscape, two per sheet, with a dashed cut between', async () => {
    expect(LOBBY_FACE).toEqual({ w: 215.9, h: 139.7 });
    const sheets = layoutLobbyCard(await pen(), lobbyInput());
    expect(sheets).toHaveLength(1);
    const cut = sheets[0]?.items.find((i) => i.k === 'line' && i.dash);
    expect(cut && cut.k === 'line' ? cut.y1 : 0).toBeCloseTo(139.7, 2);
  });

  it.each([
    ['typical', 'standard'],
    ['max', 'standard'],
    ['max', 'large'],
  ] as const)(
    '%s load, %s size: six blocks, each with a 0.35 in icon, no codes, inside the page',
    async (load, size) => {
      const p = await pen();
      const sheet = layoutLobbyCard(p, lobbyInput(load, size))[0];
      const items = sheet?.items ?? [];
      const text = textsOf(items)
        .filter((t) => !/Printed /.test(t))
        .join('\n');
      for (const t of Object.values(CARD_COPY.blocks)) expect(text).toContain(t);
      const blockIcons = items.filter(
        (i) => i.k === 'icon' && Math.abs(i.size - BLOCK_ICON) < 0.01,
      );
      expect(blockIcons).toHaveLength(12);
      for (const name of iconsOf(blockIcons))
        expect(iconArt(name), name).not.toEqual(iconArt('no-such-icon'));
      expect(text.match(/\b\d{4,}\b|[{}]|kiosk|customer/i)?.[0]).toBeUndefined();
      for (const b of boundsOf(
        p,
        items.filter((i) => i.k !== 'line' || !i.dash),
      )) {
        expect(b.r).toBeLessThanOrEqual(215.9 + 0.01);
        expect(b.b).toBeLessThanOrEqual(279.4 - 12.7 + 0.01);
      }
      const boxes = items.filter((i) => i.k === 'rect' && i.stroke && !i.fill);
      expect(boxes.length).toBeGreaterThan(0);
      for (const bx of boxes) if (bx.k === 'rect') expect(bx.box.w).toBeCloseTo(bx.box.h, 3);
    },
  );

  it('keeps each face above its footer at the large size or falls back to standard', async () => {
    const sheet = layoutLobbyCard(await pen(), lobbyInput('max', 'large'))[0];
    const last = Math.max(
      ...boundsOf(await pen(), sheet?.items ?? [])
        .filter((b) => b.y < 139.7 - 1)
        .map((b) => b.b),
    );
    expect(last).toBeLessThanOrEqual(139.7);
  });

  it('summarises a week of hours by runs of days', () => {
    const raw = JSON.stringify({
      mon: ['06:00-22:00'],
      tue: ['06:00-22:00'],
      wed: ['06:00-22:00'],
      sat: ['08:00-18:00'],
    });
    expect(weekLines(raw)).toEqual(['Mon to Wed: 6 am to 10 pm', 'Sat: 8 am to 6 pm']);
    expect(weekLines(null)).toEqual([]);
    expect(weekLines('not json')).toEqual([]);
  });
});
