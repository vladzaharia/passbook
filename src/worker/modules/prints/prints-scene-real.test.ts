import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { paperContent } from '../../../passkit/template/paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import { specDesignOf } from './pdf-spec.ts';
import { specInput } from './pdf-spec-input.ts';
import { incompleteScene } from './pdf-spec-refuse.ts';
import { NAME, paper, pass, sheet } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

const spec = () => specDesignOf(paper()) as PrintDesign;
const SCAN = pass.scanCodeDigest;
const SLOTS = [{ id: 'terms' }, { id: 'details' }];

/** paperContent -> specInput -> layoutScene, with nothing injected into `bound`. */
function through(
  custom: unknown,
  over: { personalization?: Record<string, string>; pass?: unknown } = {},
) {
  const design = resolvePaper({ schema: 1, size: 'cr80', barcode: 'qr', design: NAME, custom });
  const content = paperContent({
    slots: SLOTS,
    passJson: (over.pass ?? EVENT_PASS) as never,
    manifest: EVENT_MANIFEST as never,
    personalization: over.personalization ?? {},
    design,
    scanCode: SCAN,
  });
  const scene = layoutScene(specInput(pass, sheet('x', { design, content }), spec(), 'UTC'));
  return { scene, json: JSON.stringify(scene) };
}

describe('slot edits through the real path', () => {
  it('draws a rebound literal, and a hidden slot draws nothing', () => {
    expect(through({ slots: { terms: { text: 'Welcome back' } } }).json).toContain('Welcome back');
    expect(through({ slots: { terms: { text: 'Welcome back', hide: true } } }).json).not.toContain(
      'Welcome back',
    );
  });
});

describe('the credential guard through the real path', () => {
  const leak = (json: string) => expect(json).not.toContain('9F3K');
  const withField = {
    ...EVENT_PASS,
    eventTicket: {
      ...(EVENT_PASS as { eventTicket: object }).eventTicket,
      auxiliaryFields: [{ key: 'ref', label: 'Ref', value: SCAN }],
    },
  };

  it('keeps it off when it arrives through a field binding', () => {
    leak(through({ slots: { terms: { field: 'ref' } } }, { pass: withField }).json);
  });

  it('keeps it off when it arrives through an expression', () => {
    const { json } = through(
      { slots: { terms: { expr: '{{input.ticketNo}}' } } },
      { personalization: { ticketNo: SCAN ?? '' } },
    );
    leak(json);
  });

  it('keeps it off when it arrives through a label override', () => {
    leak(through({ slots: { terms: { text: 'Hello', label: SCAN } } }).json);
  });
});

describe('a scene that cannot be trusted', () => {
  it('refuses a scene whose door face has no code', () => {
    const { scene } = through({});
    expect(incompleteScene(scene, spec(), paper())).toBeUndefined();
    const stripped: Scene = { ...scene, pages: scene.pages.map((p) => ({ ...p, items: [] })) };
    expect(incompleteScene(stripped, spec(), paper())).toBe('nocode');
  });

  it('refuses a scene with an undrawn slot', () => {
    const { scene } = through({});
    expect(incompleteScene({ ...scene, undrawn: ['glyph:blueprint'] }, spec(), paper())).toBe(
      'undrawn:glyph:blueprint',
    );
  });
});

describe('links reach the scene input', () => {
  it('carries the org site and never a claim base', () => {
    const input = specInput(
      pass,
      sheet('x', { orgSite: 'https://harbour.example' }),
      spec(),
      'UTC',
    );
    expect(input.links).toEqual({ orgSite: 'https://harbour.example' });
  });
});
