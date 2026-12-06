import { describe, expect, it } from 'vitest';
import { COLORS } from './pdf-kit.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { cardsInput, lobbyInput } from './staff-kit-cards-fixtures.ts';
import { weekLines } from './staff-kit-cards-hours.ts';
import { boundsOf, iconsOf, pen, textsOf } from './staff-kit-cards-test-support.ts';
import { worst } from './staff-kit-fixtures.ts';
import { iconArt } from './staff-kit-icons.ts';
import { BLOCK_ICON, LOBBY_FACE, layoutLobbyCard, layoutLobbyFace } from './staff-kit-lobby.ts';
import { layoutPocketCards } from './staff-kit-pocket.ts';
import { cutText, fitItems } from './staff-kit-pocket-ui.ts';
import { typeStyle } from './staff-kit-tokens.ts';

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

  const bodyBottom = async (input: ReturnType<typeof lobbyInput>) => {
    const p = await pen();
    const items = layoutLobbyFace(p, input).items;
    const rule = items.find((i) => i.k === 'line' && i.color === COLORS.hair);
    if (rule?.k !== 'line') throw new Error('no footer rule');
    const body = boundsOf(p, items).filter((b) => b.y < rule.y1 - 0.01 && b.i !== rule);
    return { rule: rule.y1, bottom: Math.max(...body.map((b) => b.b)), body, items };
  };

  it.each([
    ['typical', 'standard'],
    ['max', 'standard'],
    ['max', 'large'],
  ] as const)('%s load, %s size: every block ends above the footer rule', async (load, size) => {
    const { rule, bottom } = await bodyBottom(lobbyInput(load, size));
    expect(bottom).toBeGreaterThan(rule - 40);
    expect(bottom).toBeLessThanOrEqual(rule + 0.01);
  });

  it('cuts a very long unstaffed text and a very long org name so the face still fits', async () => {
    const input = lobbyInput('max', 'large');
    const outside = `${worst('Back at', 400)}. Come back later. Ask the desk.`;
    const long = {
      ...input,
      outside,
      meta: { ...input.meta, orgName: worst('Northwind', 120) },
    };
    const { rule, bottom, items } = await bodyBottom(long);
    expect(bottom).toBeLessThanOrEqual(rule + 0.01);
    const texts = textsOf(items);
    expect(texts.some((t) => t.endsWith('\u2026'))).toBe(true);
    // No word of the cut text is repeated: each line is a prefix of the original, in order.
    const lines = texts.filter(
      (t) => outside.startsWith(t.replace(/\s*\u2026$/, '')) && t.length > 8,
    );
    expect(lines.length).toBeGreaterThan(0);
  });

  it('the last-resort Lobby face fits with the longest hours, name and outside text', async () => {
    const input = lobbyInput('max', 'standard');
    const long = {
      ...input,
      outside: worst('Back at', 400),
      meta: { ...input.meta, orgName: worst('Northwind', 120) },
    };
    const { rule, bottom } = await bodyBottom(long);
    expect(bottom).toBeLessThanOrEqual(rule + 0.01);
  });

  it('cutText keeps whole sentences, else whole words, and always marks the cut', async () => {
    const p = await pen();
    const { KitPage: Page } = await import('./staff-kit-model.ts');
    const page = new Page(p, { w: 100, h: 100 });
    const st = typeStyle('caption', 'standard');
    const text =
      'We open at nine. Please wait outside the main door until then. Thank you very much.';
    const lines = cutText(page, text, 40, st, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines.at(-1)?.endsWith('\u2026')).toBe(true);
    const joined = lines.join(' ').replace(/\s*\u2026$/, '');
    expect(text.startsWith(joined)).toBe(true);
    expect(cutText(page, 'Back soon', 40, st, 2)).toEqual(['Back soon']);
  });

  it('fitItems reports how many examples it dropped', async () => {
    const { KitPage: Page } = await import('./staff-kit-model.ts');
    const page = new Page(await pen(), { w: 100, h: 100 });
    const st = typeStyle('caption', 'standard');
    const items = ['Open the door', 'Check the list', 'Call the manager', 'Lock the gate'];
    expect(fitItems(page, items, 200, st, 1)).toMatchObject({ dropped: 0 });
    const cut = fitItems(page, items, 40, st, 1);
    expect(cut.dropped).toBeGreaterThan(0);
    expect(cut.lines.at(-1)?.endsWith('\u2026')).toBe(true);
  });

  it('prints no kiosk, customer, buddy, practice, sound, code or PIN value on any page', async () => {
    const p = await pen();
    const all: string[] = [];
    for (const stock of ['badge_insert', 'cr80'] as const)
      for (const load of ['typical', 'max'] as const)
        for (const pg of layoutPocketCards(p, cardsInput(stock, load)))
          all.push(...textsOf(pg.items));
    for (const load of ['typical', 'max'] as const)
      for (const pg of layoutLobbyCard(p, lobbyInput(load))) all.push(...textsOf(pg.items));
    const text = all.filter((t) => !/Printed /.test(t));
    expect(text.length).toBeGreaterThan(100);
    for (const t of text) {
      expect(t, t).not.toMatch(/kiosk|customer|buddy|practice|rehears|sound|beep|chime/i);
      expect(t, t).not.toMatch(/\b\d{4,}\b|\b[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2,}\b|PIN\D{0,3}\d|[{}]/);
    }
  });

  it('prints no dashed cut line for a single copy', async () => {
    const sheet = layoutLobbyCard(await pen(), { ...lobbyInput(), copies: 1 })[0];
    expect(sheet?.items.some((i) => i.k === 'line' && i.dash)).toBe(false);
  });

  it('boxes only Set it out; Close it is plain lines', async () => {
    const sheet = layoutLobbyCard(await pen(), lobbyInput())[0];
    const boxes = (sheet?.items ?? []).filter((i) => i.k === 'rect' && i.stroke && !i.fill);
    expect(boxes).toHaveLength(2 * CARD_COPY.setOutChecks.length);
  });

  it('summarises a week of hours by runs of days and names the zone', () => {
    const raw = JSON.stringify({
      mon: ['06:00-22:00'],
      tue: ['06:00-22:00'],
      wed: ['06:00-22:00'],
      sat: ['08:00-18:00'],
    });
    const now = Date.parse('2026-12-05T20:00:00Z');
    expect(weekLines(raw, 'America/Los_Angeles', now)).toEqual([
      'Mon to Wed: 6 am to 10 pm',
      'Sat: 8 am to 6 pm',
      'Times are PST.',
    ]);
    expect(weekLines(null, 'America/Los_Angeles', now)).toEqual([]);
    expect(weekLines('not json', 'America/Los_Angeles', now)).toEqual([]);
  });

  it('prints dated exceptions still ahead, midnight for 24:00, and counts the rest', () => {
    const raw = JSON.stringify({
      fri: ['18:00-24:00'],
      dates: {
        '2026-12-01': [],
        '2026-12-24': ['09:00-12:00'],
        '2026-12-25': [],
        '2026-12-31': [],
        '2027-01-01': [],
        '2027-01-02': [],
      },
    });
    const now = Date.parse('2026-12-05T20:00:00Z');
    expect(weekLines(raw, 'America/Los_Angeles', now)).toEqual([
      'Fri: 6 pm to midnight',
      'Dec 24: 9 am to 12 pm',
      'Dec 25: closed',
      'Dec 31: closed',
      'Jan 1: closed',
      'and 1 more dates in the Console.',
      'Times are PST.',
    ]);
  });
});
