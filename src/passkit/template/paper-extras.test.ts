import { describe, expect, it } from 'vitest';
import type { PrintDesign, PrintDesignInput } from '../print/schema.ts';
import { PrintDesignSchema } from '../print/schema.ts';
import type { TemplateManifest } from '../types.ts';
import { resolvePaper } from './paper.ts';
import { EVENT_MANIFEST, EVENT_PASS } from './paper-fixtures.ts';
import { paperManifestIssues } from './paper-static.ts';

const BASE = { schema: 1, size: 'a4', barcode: 'qr' };
const withPaper = (paper: unknown): TemplateManifest =>
  ({ ...EVENT_MANIFEST, paper }) as unknown as TemplateManifest;
const codes = (paper: unknown, designs?: PrintDesign[]) =>
  paperManifestIssues(withPaper(paper), { passJson: EVENT_PASS, designs }).map((i) => i.code);

const bg = { id: 'bg', type: 'fill', role: 'bg', bleed: true, box: { l: 0, t: 0, r: 0, b: 0 } };
const code = { id: 'code', type: 'code', symbology: 'qr', box: { r: 4, w: 34, b: 4, h: 34 } };
const title = {
  id: 'title',
  type: 'text',
  bind: { role: 'title' },
  font: 'bold',
  size: [13, 8],
  colour: 'fg',
  box: { l: 4, t: 4, w: 40, h: 8 },
};
const extra = {
  id: 'extra',
  type: 'barcode',
  symbology: 'qr',
  bind: { role: 'title' },
  box: { l: 4, b: 4, w: 20, h: 20 },
};
const design = (slots: unknown[] = []): PrintDesign =>
  PrintDesignSchema.parse({
    id: 'test-card',
    name: 'Test',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': { front: { slots: [bg, title, code, ...slots] }, back: { slots: [] } },
    },
  } as PrintDesignInput);
const CARD = { schema: 1, size: 'cr80', barcode: 'qr' };

describe('paper extras', () => {
  it('resolves every new key', () => {
    const d = resolvePaper({
      ...BASE,
      design: 'ticket-stub',
      faces: 'front',
      punch: true,
      palette: 'brand',
      art: { front: 'artwork', focus: [0.5, 0.5] },
      logo: 'hide',
      add: true,
      custom: { slots: { title: { role: 'venue' } }, options: { rail: 'left' } },
      back: [{ title: 'Note', text: 'Hello' }],
    });
    expect(d).toMatchObject({ design: 'ticket-stub', faces: 'front', punch: true, logo: 'hide' });
    expect(d.custom?.slots.get('title')).toEqual({ role: 'venue' });
    expect(d.back).toHaveLength(1);
  });

  it('a bad custom drops only custom: the design and size stay', () => {
    const d = resolvePaper({
      ...BASE,
      size: 'letter',
      design: 'ticket-stub',
      custom: { slots: 7 },
    });
    expect(d).toMatchObject({ size: 'letter', design: 'ticket-stub' });
    expect(d.custom).toBeUndefined();
    expect(codes({ ...CARD, design: 'test-card', custom: { slots: 7 } }, [design()])).toEqual([
      'PAPER_SLOT',
    ]);
  });

  it('refuses reserved keys in custom.slots', () => {
    for (const key of ['__proto__', 'constructor']) {
      const custom = JSON.parse(`{"slots":{"${key}":{"hide":true}}}`);
      const d = resolvePaper({ ...BASE, custom });
      expect(d.custom).toBeUndefined();
      expect(Object.keys({})).not.toContain('hide');
      expect(codes({ ...BASE, custom })).toEqual(['PAPER_KEY']);
    }
  });

  it('refuses a block over 16 KB', () => {
    const slots = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`s${i}`, { text: 'x'.repeat(500) }]),
    );
    const list = (p: string) => ({
      blocks: Array.from({ length: 8 }, (_, i) => ({
        id: `${p}${i}`,
        kind: 'note',
        text: 'y'.repeat(500),
      })),
    });
    const blocks = { regions: { details: list('d'), info: list('i') } };
    expect(codes({ ...BASE, custom: { slots } })).not.toContain('PAPER_TOO_LARGE');
    expect(codes({ ...BASE, custom: { slots }, blocks })).toContain('PAPER_TOO_LARGE');
  });

  it('refuses faces and punch on a page size', () => {
    expect(codes({ ...BASE, faces: 'front' })).toContain('PAPER_FACES');
    expect(codes({ ...BASE, punch: true })).toContain('PAPER_PUNCH');
  });

  it('refuses add for a staff-only ticket and without a claim code', () => {
    expect(codes({ ...BASE, add: true, holder: false })).toContain('PAPER_ADD');
    expect(codes({ ...CARD, design: 'test-card', add: true }, [design()])).toContain('PAPER_ADD');
  });

  it('checks the design against the registry', () => {
    expect(codes({ ...CARD, design: 'nope' }, [design()])).toContain('PAPER_DESIGN');
    expect(codes({ ...BASE, design: 'test-card' }, [design()])).toContain('PAPER_DESIGN_SIZE');
  });

  it('locks the code slots and refuses a credential in a second code', () => {
    const d = design([extra]);
    const paper = (slot: string, edit: unknown) => ({
      ...CARD,
      design: 'test-card',
      custom: { slots: { [slot]: edit } },
    });
    expect(codes(paper('code', { hide: true }), [d])).toContain('PAPER_SLOT_LOCKED');
    expect(codes(paper('nope', { hide: true }), [d])).toContain('PAPER_SLOT');
    expect(codes(paper('bg', { hide: true }), [d])).toContain('PAPER_SLOT_DECOR');
    expect(codes(paper('bg', { hide: true }), [d])).not.toContain('PAPER_SLOT_LOCKED');
    expect(codes(paper('extra', { expr: 'pass.serialNumber' }), [d])).toContain(
      'PAPER_SECOND_CODE',
    );
    expect(codes(paper('title', { role: 'nope' }), [d])).toContain('PAPER_BIND');
    expect(codes(paper('title', { text: '{{pass.scanCode}}' }), [d])).toContain('PAPER_SCAN_CODE');
    expect(codes(paper('title', { role: 'venue' }), [d])).toEqual([]);
  });

  it('refuses to hide the footer', () => {
    const footer = { id: 'foot', type: 'meta', size: 6, box: { l: 4, b: 3, w: 40, h: 4 } };
    const custom = { slots: { foot: { hide: true } } };
    expect(codes({ ...CARD, design: 'test-card', custom }, [design([footer])])).toContain(
      'PAPER_SLOT_LOCKED',
    );
  });

  it('warns for a palette under contrast, not for the forced mono', () => {
    const palette = { bg: '#777777', fg: '#808080', accent: '#000000' };
    expect(codes({ ...BASE, palette })).toEqual(['PAPER_CONTRAST']);
  });

  it('slot edits on a design that does not resolve are an issue, not skipped', () => {
    const paper = { ...CARD, design: 'nope', custom: { slots: { title: { role: 'venue' } } } };
    const issues = paperManifestIssues(withPaper(paper), {
      passJson: EVENT_PASS,
      designs: [design()],
    });
    expect(issues.map((i) => i.code)).toEqual(['PAPER_DESIGN', 'PAPER_SLOT']);
    expect(issues[1]?.path).toBe('paper.custom.slots.title');
  });

  it('checks the expression syntax of a second code too', () => {
    const paper = {
      ...CARD,
      design: 'test-card',
      custom: { slots: { extra: { expr: '{{name' } } },
    };
    expect(codes(paper, [design([extra])])).toContain('PAPER_EXPR');
  });

  it('names the barcode message when a field carries it', () => {
    const pass = {
      ...EVENT_PASS,
      eventTicket: {
        ...(EVENT_PASS as unknown as { eventTicket: object }).eventTicket,
        auxiliaryFields: [{ key: 'msg', label: 'Msg', value: 'SECRET-SCAN-CODE' }],
      },
    };
    const paper = {
      ...CARD,
      design: 'test-card',
      custom: { slots: { title: { field: 'msg' } } },
    };
    const issues = paperManifestIssues(withPaper(paper), {
      passJson: pass as never,
      designs: [design()],
    });
    expect(issues.map((i) => i.message)).toEqual(['The barcode message is never printed.']);
  });
});
