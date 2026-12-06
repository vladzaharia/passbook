import { describe, expect, it } from 'vitest';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { cardsInput } from './staff-kit-cards-fixtures.ts';
import { examplesOf } from './staff-kit-cards-rows.ts';
import { boundsOf, iconsOf, pen, textsOf } from './staff-kit-cards-test-support.ts';
import { iconArt } from './staff-kit-icons.ts';
import type { KitPage } from './staff-kit-model.ts';
import { layoutPocketCards, PIECE, PIECE_GAP } from './staff-kit-pocket.ts';
import { drawBack, drawFront } from './staff-kit-pocket-face.ts';
import { type CardStock, FACE, INSET, SLOT } from './staff-kit-pocket-ui.ts';
import { pt } from './staff-kit-tokens.ts';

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

  it('prints no cut text on any CR80 face at the typical load', async () => {
    const { out } = await draw('cr80', 'typical');
    for (const o of out) {
      const cut = textsOf(o.page.items).filter((t) => t.endsWith('\u2026'));
      expect(cut, `${o.role} ${o.side}`).toEqual([]);
    }
  });

  it('shrinks a long org name to the minimum, then cuts it at a word with an ellipsis', async () => {
    const p = await pen();
    const { KitPage: Page } = await import('./staff-kit-model.ts');
    const input = cardsInput('badge_insert');
    const c = input.cards[0];
    if (!c) throw new Error('no card');
    const name = 'Northwind Westbrook Harbourside Community Wellness Collective';
    const page = new Page(p, FACE.badge_insert);
    drawFront(page, 'badge_insert', { ...input.meta, orgName: name }, c);
    const shown = textsOf(page.items).find((t) => t.startsWith('Northwind'));
    expect(shown?.endsWith('\u2026')).toBe(true);
    const words = (shown ?? '').slice(0, -1).split(' ');
    expect(name.startsWith(words.join(' '))).toBe(true);
    expect(name.split(' ').slice(0, words.length)).toEqual(words);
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
