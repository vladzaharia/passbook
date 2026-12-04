import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { GUEST_SENTENCES, KIT_COPY, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import { pdfText, readPdf } from './pdf-read.ts';
import { layoutDoorGuide, renderDoorGuide } from './staff-kit-door.ts';
import { editionOf } from './staff-kit-edition.ts';
import { doorInput } from './staff-kit-fixtures.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { effectiveModules, hoursToday } from './staff-kit-session.ts';
import { gridOf, KIT_PAPER_MM } from './staff-kit-tokens.ts';

async function layout(load: 'typical' | 'max', size: 'standard' | 'large') {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const page = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return layoutDoorGuide(
    new Pen(page, fonts, false, { lossy: false }, dim.h),
    'letter',
    doorInput(load, size),
  );
}

describe('door guide layout', () => {
  it('matches the layout snapshot', async () => {
    const { pages } = await layout('typical', 'standard');
    expect(
      pages.map((p) =>
        p
          .snapshot()
          .filter((i) => i.k === 'text')
          .map((i) => (i.k === 'text' ? i.text : '')),
      ),
    ).toMatchSnapshot();
  });

  it.each([
    ['typical', 'standard'],
    ['max', 'standard'],
    ['max', 'large'],
  ] as const)('%s load, %s size fits both pages', async (load, size) => {
    const { ends } = await layout(load, size);
    const bottom = contentBottom(gridOf('letter'));
    for (const e of ends) expect(e).toBeLessThanOrEqual(bottom + 0.01);
  });

  it('prints copy from the shared sources', async () => {
    const { pages } = await layout('typical', 'standard');
    const all = pages
      .flatMap((p) => p.items.flatMap((i) => (i.k === 'text' ? [i.text] : [])))
      .join('\n');
    expect(all).toContain(KIT_COPY.houseRules);
    expect(all).toContain(RULE_COPY.in.heading);
    expect(all).toContain(Object.values(GUEST_SENTENCES)[0]);
  });
});

describe('door guide render', () => {
  it('renders two pages per copy', async () => {
    const bytes = await renderDoorGuide(env.ASSETS, doorInput(), {
      paper: 'letter',
      copies: 2,
      greyscale: false,
    });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(await readPdf(bytes)).toHaveLength(4);
    expect(await pdfText(bytes)).toContain('Northwind Fitness');
  });
});

describe('edition and session helpers', () => {
  it('edition is stable and content-sensitive', () => {
    expect(editionOf({ a: 1 })).toBe(editionOf({ a: 1 }));
    expect(editionOf({ a: 1 })).not.toBe(editionOf({ a: 2 }));
  });

  it('hoursToday reads the session zone', () => {
    const raw = JSON.stringify({ fri: ['18:00-23:00'] });
    // 2026-12-05 03:00 UTC is Friday 19:00 in Los Angeles.
    expect(hoursToday(raw, Date.UTC(2026, 11, 5, 3), 'America/Los_Angeles')).toBe('6 pm to 11 pm');
    expect(hoursToday(null, 0, 'UTC')).toBeNull();
  });

  it('effectiveModules applies on and off', () => {
    const base = { preset: 'gym', modulesOn: [], modulesOff: [] } as never;
    const mods = effectiveModules(base);
    expect(effectiveModules({ ...(base as object), modulesOff: [mods[0]] } as never)).not.toContain(
      mods[0],
    );
  });
});
