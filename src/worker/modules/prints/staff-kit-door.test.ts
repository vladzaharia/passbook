import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  SCAN_HEADS_UP_REASONS,
  SCAN_REFUSED_REASONS,
} from '../../../shared/contracts/scan-reasons.ts';
import { GUEST_SENTENCES, KIT_COPY, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { RULE, reasonTone } from '../../../shared/staff-training/rule.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import { pdfText, readPdf } from './pdf-read.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { layoutDoorGuide, renderDoorGuide } from './staff-kit-door.ts';
import { DECIDER_TONE } from './staff-kit-door-p2.ts';
import { doorEdition, editionOf } from './staff-kit-edition.ts';
import { doorInput } from './staff-kit-fixtures.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { hoursToday } from './staff-kit-session.ts';
import { effectiveModules, setupSignals } from './staff-kit-signals.ts';
import { gridOf, KIT_PAPER_MM } from './staff-kit-tokens.ts';

async function layout(
  load: 'typical' | 'max',
  size: 'standard' | 'large',
  input = doorInput(load, size),
) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const page = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return layoutDoorGuide(new Pen(page, fonts, false, { lossy: false }, dim.h), 'letter', input);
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

describe('door guide content', () => {
  const texts = (pages: Awaited<ReturnType<typeof layout>>['pages']) =>
    pages.flatMap((p) => p.items.flatMap((i) => (i.k === 'text' ? [i.text] : [])));

  it('colours decisions by the app reason classes: heads-up yellow, refused red, client grey', () => {
    expect(RULE.find((r) => r.id === 'decide')?.tone).toBe('yellow');
    expect(DECIDER_TONE.manager).toEqual({ tone: 'yellow', shape: 'triangle' });
    expect(DECIDER_TONE.door.tone).toBe(reasonTone(SCAN_HEADS_UP_REASONS[0]));
    expect(DECIDER_TONE.red.tone).toBe(reasonTone(SCAN_REFUSED_REASONS[0]));
    expect(DECIDER_TONE.grey).toEqual({ tone: 'grey', shape: 'rounded-square' });
  });

  it('prints the empty line and no form chips when the door accepts no pass', async () => {
    const all = texts(
      (
        await layout('typical', 'standard', {
          ...doorInput('typical', 'standard'),
          templates: [],
          forms: [],
        })
      ).pages,
    );
    expect(all).toContain(KIT_PRINT_COPY.noneAccepted);
    for (const f of [...KIT_PRINT_COPY.forms, KIT_PRINT_COPY.emailForm])
      expect(all).not.toContain(f.label);
    expect(all).not.toContain(KIT_PRINT_COPY.showsCode);
  });

  it('draws accepted-pass cards in each template own colours', async () => {
    const { pages } = await layout('typical', 'standard');
    const fills = pages[0]?.items.flatMap((i) => (i.k === 'rect' && i.fill ? [i.fill] : [])) ?? [];
    expect(fills).toContain('#0f766e');
    expect(fills).toContain('#fde68a');
  });

  it('draws the template-art motif only when the motif is on', async () => {
    const fillsOf = async (motif: string[]) => {
      const input = doorInput('typical', 'standard');
      input.meta.motif = motif;
      const { pages } = await layout('typical', 'standard', input);
      return pages[0]?.items.flatMap((i) => (i.k === 'rect' && i.fill ? [i.fill] : [])) ?? [];
    };
    expect(await fillsOf(['#abcdef'])).toContain('#abcdef');
    expect(await fillsOf([])).not.toContain('#abcdef');
  });

  it('wraps a long org name instead of cutting it off', async () => {
    const input = doorInput('typical', 'standard');
    input.meta.orgName = 'Northwind Fitness and Swim Centre of the Bay';
    const { pages } = await layout('typical', 'standard', input);
    const all = texts(pages);
    expect(all.join(' ')).not.toContain('…');
    expect(all.join(' ')).toContain(input.meta.orgName);
  });

  it('prints known managers as names and write-in lines only when none are known', async () => {
    const named = texts((await layout('typical', 'standard')).pages).join('\n');
    expect(named).toContain('Manager A');
    expect(named).not.toContain(KIT_COPY.managerTonight);
    const input = doorInput('typical', 'standard');
    input.approvers = [];
    const blank = texts((await layout('typical', 'standard', input)).pages).join('\n');
    expect(blank).toContain(KIT_COPY.managerTonight);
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

  it('door edition changes with the logo, greyscale and hours, never with the day', () => {
    const base = {
      body: { templates: [] },
      name: 'Front door',
      org: 'Northwind',
      accent: null,
      mark: 'full',
      greyscale: false,
      size: 'standard',
      cover: 'panel',
      motif: 'none',
      paper: 'letter',
      hours: null,
    };
    const code = doorEdition(base);
    expect(doorEdition({ ...base })).toBe(code);
    expect(doorEdition({ ...base, mark: { kind: 'logo', url: 'x' } })).not.toBe(code);
    expect(doorEdition({ ...base, greyscale: true })).not.toBe(code);
    expect(doorEdition({ ...base, hours: JSON.stringify({ fri: ['06:00-22:00'] }) })).not.toBe(
      code,
    );
    expect(doorEdition(base)).not.toBe(editionOf(base));
  });

  it('hoursToday reads the session zone', () => {
    const raw = JSON.stringify({ fri: ['18:00-23:00'] });
    // 2026-12-05 03:00 UTC is Friday 19:00 in Los Angeles.
    expect(hoursToday(raw, Date.UTC(2026, 11, 5, 3), 'America/Los_Angeles')).toBe('6 pm to 11 pm');
    expect(hoursToday(null, 0, 'UTC')).toBeNull();
  });

  it('turns modules on from the session settings whatever the preset', () => {
    const signals = setupSignals({
      settings: {
        checkIn: { mode: 'in_out' },
        showPhoto: true,
        offline: true,
        whenOffline: 'list',
        hardLimit: false,
        letInAgain: 'anyone',
        reader: 'none',
      },
      hours: null,
      eventIds: [],
    });
    expect([...signals].sort()).toEqual([
      'checkin_limited',
      'offline_decide_or_list',
      'show_photo',
      'tracks_in_out',
    ]);
    const setup = { preset: 'custom', modulesOn: [], modulesOff: ['offline'] } as never;
    const mods = effectiveModules(setup, signals);
    expect(mods).toEqual(expect.arrayContaining(['ins_outs', 'photo_name']));
    expect(mods).not.toContain('offline');
  });

  it('effectiveModules applies on and off', () => {
    const base = { preset: 'gym', modulesOn: [], modulesOff: [] } as never;
    const mods = effectiveModules(base);
    expect(effectiveModules({ ...(base as object), modulesOff: [mods[0]] } as never)).not.toContain(
      mods[0],
    );
  });
});
