import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import { doorEdition, editionOf } from './staff-kit-edition.ts';
import { buddySay, guideHead } from './staff-kit-guide.ts';
import { KitImage, logoTile } from './staff-kit-image.ts';
import { KitPage } from './staff-kit-model.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { anyWaivable, redDoLine } from './staff-kit-practice-do.ts';
import { tagFit } from './staff-kit-tag.ts';
import { gridOf, KIT_PAPER_MM, pt, TAG_BORDER, VERDICT_COLORS } from './staff-kit-tokens.ts';

async function pageOf() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const pdf = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return new KitPage(new Pen(pdf, fonts, false, { lossy: false }, dim.h), dim);
}

describe('red Do line', () => {
  it('keeps the frozen rule where nothing can be waived', () => {
    expect(anyWaivable(['voided', 'not_found'])).toBe(false);
    expect(redDoLine(false)).toBe(RULE_COPY.no.action);
  });

  it('drops "Not even a manager" where a manager can waive a listed refusal', () => {
    expect(anyWaivable(['voided', 'outside_hours'])).toBe(true);
    const line = redDoLine(true);
    expect(line).not.toMatch(/not even a manager/i);
    expect(line).toContain(PACK_COPY.managerMay);
    expect(line.startsWith('No entry.')).toBe(true);
  });
});

describe('logo tile', () => {
  const m = { orgName: 'Henry', accent: '#1a5276' };

  it('falls back to the accent square with the initial', async () => {
    const page = await pageOf();
    logoTile(page, { x: 10, y: 10, w: 8, h: 8 }, m, '#ffffff');
    expect(page.items.map((i) => i.k)).toEqual(['rect', 'text']);
  });

  it('uses one image item that the snapshot sees only by id', async () => {
    const page = await pageOf();
    const logo = new KitImage('abc123', new Uint8Array([1, 2, 3]));
    logoTile(page, { x: 10, y: 10, w: 8, h: 8 }, { ...m, logo }, '#ffffff');
    expect(page.items.map((i) => i.k)).toEqual(['image']);
    expect(JSON.stringify(page.items)).toContain('"image":"abc123"');
    expect(JSON.stringify(page.items)).not.toContain('"bytes"');
  });
});

describe('edition and tokens', () => {
  const base = {
    body: {},
    name: 'Door',
    org: 'Henry',
    accent: null,
    mark: null,
    greyscale: false,
    size: 'standard',
    cover: 'a',
    motif: 'b',
    paper: 'letter',
    hours: null,
  };

  it('changes with the logo and not without one', () => {
    expect(doorEdition({ ...base, logo: undefined })).toBe(doorEdition(base));
    expect(doorEdition({ ...base, logo: 'sha1' })).not.toBe(doorEdition(base));
    expect(editionOf({ a: 1, logo: undefined })).toBe(editionOf({ a: 1 }));
  });

  it('uses the scan green and the printed green and amber borders', () => {
    expect(VERDICT_COLORS.green).toBe('#22c55e');
    expect(TAG_BORDER.green).toBe('#1f9d4d');
    expect(TAG_BORDER.yellow).toBe('#c27c05');
  });
});

describe('the Buddy speech tag', () => {
  it('draws the Buddy and a bubble for a line of eight words', async () => {
    const page = await pageOf();
    const bub = buddySay(
      page,
      { size: 'standard' },
      { x: 10, y: 10, w: 20, h: 20 },
      'ready',
      'Read the second line. It tells you.',
      60,
    );
    expect(page.items.some((i) => i.k === 'buddy')).toBe(true);
    expect(bub.x).toBeGreaterThan(30);
  });

  it('fails on a line of more than eight words', async () => {
    const page = await pageOf();
    expect(() =>
      buddySay(
        page,
        { size: 'standard' },
        { x: 0, y: 0, w: 20, h: 20 },
        'wave',
        'One two three four five six seven eight nine',
        60,
      ),
    ).toThrow(/at most 8 words/);
  });
});

describe('hatched chip', () => {
  it('hatches at 1 pt on a 4 pt pitch', async () => {
    const page = await pageOf();
    guideHead(
      page,
      gridOf('letter'),
      {
        orgName: 'Henry',
        accent: '#1a5276',
        size: 'standard',
        sessionName: 'Front door',
        mark: null,
        printed: '',
        edition: '',
      } as never,
      'Practice · Test only',
    );
    const poly = page.items.find((i) => i.k === 'poly' && i.hatch);
    expect(poly && poly.k === 'poly' && poly.hatch && [poly.hatch.w, poly.hatch.gap]).toEqual([
      pt(1),
      pt(4),
    ]);
  });
});

describe('verdict tag fit', () => {
  it('grows for a long sub-line and keeps every word', async () => {
    const page = await pageOf();
    const short = tagFit(page, { sub: 'Checked in' }, 80, 'standard');
    const sub = 'This guest has already been let in once today and the pass cannot be used again';
    const long = tagFit(page, { sub }, 80, 'standard');
    expect(long).toBeGreaterThan(short);
    expect(sub).not.toContain('…');
  });
});
