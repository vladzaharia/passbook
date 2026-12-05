import { describe, expect, it } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { Scene, SceneItem } from '../../../passkit/print/scene.ts';
import {
  type PrintDesign,
  type PrintDesignInput,
  PrintDesignSchema,
} from '../../../passkit/print/schema.ts';
import { PAPER_COPY } from '../../../shared/copy/print.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { pdfText, readPdf } from './pdf-read.ts';
import { renderSpecPdf } from './pdf-spec.ts';
import { specInput } from './pdf-spec-input.ts';
import { opts, paper, pass, sheet, stub } from './prints-scene-fixtures.ts';

const all = { l: 0, t: 0, r: 0, b: 0 };
const base = {
  id: 'fixture-settings',
  name: 'Settings',
  fits: { kinds: ['admission'] },
  formats: {
    'card-landscape': {
      front: {
        slots: [
          { id: 'bg', type: 'fill', role: 'bg', bleed: true, box: all },
          { id: 'art', type: 'art', bleed: true, box: { l: 0, t: 0, r: 0, h: 14 } },
          { id: 'logo', type: 'logo', plate: 'bg', box: { l: 4, t: 4, w: 10, h: 10 } },
          {
            id: 'title',
            type: 'text',
            bind: { role: 'title' },
            font: 'bold',
            size: [10, 8],
            colour: 'fg',
            box: { l: 16, t: 4, w: 30, h: 10 },
          },
          {
            id: 'details',
            type: 'lines',
            bind: { role: 'bring' },
            size: 7,
            max: 3,
            box: { l: 4, t: 26, w: 38, h: 24 },
          },
          { id: 'code', type: 'code', symbology: 'qr', box: { r: 8, w: 30, b: 4, h: 30 } },
        ],
      },
      back: {
        slots: [
          { id: 'ground', type: 'fill', role: 'paper', box: all },
          { id: 'art', type: 'art', bleed: true, box: { l: 0, t: 0, r: 0, h: 12 } },
          { id: 'blocks', type: 'back', box: { l: 4, t: 14, w: 70, h: 36 } },
        ],
      },
    },
  },
};
const design = (extra: object = {}): PrintDesign =>
  PrintDesignSchema.parse({ ...base, ...extra } as unknown as PrintDesignInput);
const spec = design();
const png = { id: 'png', bytes: new Uint8Array([1]) };

const sceneOf = (over: Parameters<typeof sheet>[1] = {}, d: PrintDesign = spec): Scene =>
  layoutScene(specInput(pass, sheet('Night', over), d, 'Pacific/Auckland'));
const flat = (s: Scene) => JSON.stringify(s);
const items = (s: Scene): SceneItem[] => s.pages.flatMap((p) => p.items);
const withContent = (bound: Record<string, string | string[]>) => {
  const s = sheet('Night');
  return { content: { ...s.content, bound: { ...s.content.bound, ...bound } } };
};

describe('each paper setting changes the scene', () => {
  const plain = flat(sceneOf());

  it('a hidden slot is not drawn', () => {
    const custom = { slots: new Map([['title', { hide: true as const }]]), options: new Map() };
    expect(flat(sceneOf({ design: paper({ custom }) }))).not.toBe(plain);
    expect(flat(sceneOf({ design: paper({ custom }) }))).not.toContain('Night');
  });

  it('a slot rebound to a role, a field or a literal shows that value', () => {
    const edit = (e: object) =>
      paper({ custom: { slots: new Map([['title', e]]), options: new Map() } });
    const content = withContent({
      'role:terms': 'Valid for one entry.',
      'field:tier': 'Gold tier',
      'text:Welcome': 'Welcome',
    });
    expect(flat(sceneOf({ design: edit({ role: 'terms' }), ...content }))).toContain('Valid');
    expect(flat(sceneOf({ design: edit({ field: 'tier' }), ...content }))).toContain('Gold');
    expect(flat(sceneOf({ design: edit({ text: 'Welcome' }), ...content }))).toContain('Welcome');
  });

  it('the brand palette draws the org colours', () => {
    const brand = { bg: '#0a7a3c', fg: '#ffffff', label: '#f4d03f' };
    const out = flat(sceneOf({ design: paper({ palette: 'brand' }), brand }));
    expect(out).not.toBe(plain);
    expect(flat(sceneOf({ brand }))).toBe(plain);
  });

  it('print art draws on each face, and the focus moves it', () => {
    const art = { 'print-front': png, 'print-back': png };
    const drawn = (s: Scene) =>
      items(s).filter((i) => i.type === 'image' && i.ref.startsWith('art:'));
    const withArt = sceneOf({ images: { print: art } });
    expect(drawn(withArt).map((i) => (i as { ref: string }).ref)).toEqual([
      'art:print-front',
      'art:print-back',
    ]);
    expect(drawn(sceneOf())).toHaveLength(0);
    const focus = sceneOf({
      design: paper({ art: { focus: [0.1, 0.9] } }),
      images: { print: art },
    });
    expect(flat(focus)).not.toBe(flat(withArt));
  });

  it('back blocks flow on the card back', () => {
    const back = [{ title: 'Bring', lines: ['Photo ID at the door'], derived: false }];
    const s = sheet('Night');
    const out = sceneOf({ content: { ...s.content, back } });
    expect(flat(out)).toContain('Photo ID at the door');
    expect(flat(sceneOf())).not.toContain('Photo ID');
  });

  it('hiding the logo leaves it out', () => {
    const shown = sceneOf({ images: { logo: png } });
    const hidden = sceneOf({ design: paper({ logo: 'hide' }), images: { logo: png } });
    expect(items(shown).some((i) => i.type === 'image' && i.ref === 'logo')).toBe(true);
    expect(items(hidden).some((i) => i.type === 'image' && i.ref === 'logo')).toBe(false);
  });

  it('a Test print draws the watermark', () => {
    const out = flat(sceneOf({ mode: 'test' }));
    expect(out).not.toBe(plain);
    expect(out).toContain(PAPER_COPY.testMark);
  });
});

describe('punch', () => {
  it('draws on a design that keeps the hole clear', async () => {
    const { ctx, warn } = stub();
    const out = await renderSpecPdf(
      ctx,
      pass,
      design({ punch: true }),
      sheet('x', { design: paper({ punch: true }) }),
      opts,
    );
    expect(out).toBeInstanceOf(Uint8Array);
    expect(warn).not.toHaveBeenCalled();
  });

  it('is refused with a logged fallback on a design that does not', async () => {
    const { ctx, warn } = stub();
    const out = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('x', { design: paper({ punch: true }) }),
      opts,
    );
    expect(out).toEqual({ refused: 'unsupported:punch', engineFailure: false });
    expect(warn.mock.calls[0]?.[1]).toMatchObject({
      code: 'PRINT_SPEC_FALLBACK',
      reason: 'unsupported:punch',
    });
  });
});

describe('through the PDF', () => {
  it('a Test pass carries the watermark, read back from the PDF', async () => {
    const { ctx, warn } = stub();
    const live = await renderSpecPdf(ctx, pass, spec, sheet('Night'), opts);
    const test = await renderSpecPdf(ctx, pass, spec, sheet('Night', { mode: 'test' }), opts);
    expect(test).toBeInstanceOf(Uint8Array);
    expect(warn).not.toHaveBeenCalled();
    expect(await pdfText(test as Uint8Array)).toContain(PAPER_COPY.testMark);
    expect(await pdfText(live as Uint8Array)).not.toContain(PAPER_COPY.testMark);
  });

  it('a paper size on a home sheet goes through the composer', async () => {
    const { ctx, warn } = stub();
    const out = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('Night', { design: paper({ sheet: 'a4' }) }),
      opts,
    );
    expect(out).toBeInstanceOf(Uint8Array);
    expect(warn).not.toHaveBeenCalled();
    const pages = await readPdf(out as Uint8Array);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.size.w).toBeCloseTo((210 * 72) / 25.4, 0);
    expect(await pdfText(out as Uint8Array)).toContain('Harbour');
  });
});

describe('the credential guard on custom slots', () => {
  it('blanks a capability URL an org put in a custom slot', async () => {
    const { ctx } = stub();
    const url = 'See https://x.test/w/abc123';
    const custom = { slots: new Map([['title', { text: url }]]), options: new Map() };
    const content = withContent({ [`text:${url}`]: url });
    const out = await renderSpecPdf(
      ctx,
      pass,
      spec,
      sheet('x', { design: paper({ custom }), ...content }),
      opts,
    );
    expect(out).toBeInstanceOf(Uint8Array);
    expect(await pdfText(out as Uint8Array)).not.toContain('abc123');
    expect(sceneOf({ design: paper({ custom }), ...content }).blanked).toEqual(['title']);
  });

  it('still falls back when the door code is blanked', async () => {
    const { ctx, warn } = stub();
    const secrets = { scanCode: DEMO_PRINT_CODE, barcodeMessages: [] };
    const out = await renderSpecPdf(ctx, pass, spec, sheet('x', { secrets }), opts);
    expect(out).toEqual({ refused: 'blanked:code', engineFailure: false });
    expect(warn.mock.calls[0]?.[1].reason).toBe('blanked:code');
  });
});
