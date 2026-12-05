import { describe, expect, it } from 'vitest';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { EXTRAS, inputFor } from '../../../passkit/print/layout-fixtures.ts';
import type { SceneItem, SceneText } from '../../../passkit/print/scene.ts';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { blockListsOf } from '../../../passkit/template/paper-blocks.ts';
import { paperContent } from '../../../passkit/template/paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import { layoutContent } from './pdf-spec-input.ts';

const words = (items: SceneItem[]): string[] =>
  items.flatMap((i) =>
    i.type === 'text'
      ? [(i as SceneText).runs.map((r) => r.text).join('')]
      : i.type === 'group' || i.type === 'clip'
        ? words(i.items)
        : [],
  );

/** Where each allow-listed path gets its value in the pass, so a credential can sit behind it. */
const PATHS: Record<string, (v: string) => Record<string, unknown>> = {
  'holder.name': (v) => ({ attendeeName: v }),
  'event.title': (v) => ({ eventName: v }),
  'event.venue': (v) => ({ venueName: v }),
  'event.address': (v) => ({ venueRegionName: v }),
  'event.room': (v) => ({ venueRoom: v }),
  'pass.type': (v) => ({ admissionLevel: v }),
  'pass.seat': (v) => ({ seats: [{ seatNumber: v }] }),
};

/** Every block kind that evaluates block text, given the text to evaluate. */
const KINDS: Record<string, (text: string) => object> = {
  heading: (text) => ({ kind: 'heading', text }),
  note: (text) => ({ kind: 'note', text }),
  field: (text) => ({ kind: 'field', label: 'L', text }),
  columns: (text) => ({
    kind: 'columns',
    pairs: [
      { label: 'L', text },
      { label: 'M', text: 'x' },
    ],
  }),
  list: (text) => ({ kind: 'list', lines: [text] }),
  chips: (text) => ({ kind: 'chips', items: [text] }),
  terms: (text) => ({ kind: 'terms', text }),
};

/** What the binder knows is a credential, and where the pass or personalization holds it. */
const CREDENTIALS: Record<
  string,
  { printed: string; pass?: object; personal?: Record<string, string | number> }
> = {
  scanCode: { printed: 'SCAN-CODE-77Q2' },
  serial: { printed: 'SERIAL-7788-ZXQ', pass: { serialNumber: 'SERIAL-7788-ZXQ' } },
  barcodeMessage: {
    printed: 'BARCODE-MSG-5521',
    pass: { barcodes: [{ format: 'PKBarcodeFormatQR', message: 'BARCODE-MSG-5521' }] },
  },
  barcodeAltText: {
    printed: 'ALT-TXT-90417',
    pass: { barcodes: [{ format: 'PKBarcodeFormatQR', message: 'x', altText: 'ALT-TXT-90417' }] },
  },
  lookupString: { printed: 'TKT-33021-B', personal: { ticketNo: 'TKT-33021-B' } },
  lookupNumber: { printed: '40012345', personal: { ticketNo: 40012345 } },
};

/**
 * The production path with the engine's own credential list EMPTY: only the binder's guard stands,
 * so a value the guard dropped must draw as an empty block, never from some other channel.
 */
function drawn(kind: string, path: string, cred: string, value: string): string {
  const c = CREDENTIALS[cred];
  if (!c) throw new Error(cred);
  const design = resolvePaper({
    schema: 1,
    size: 'a4',
    barcode: 'qr',
    blocks: {
      regions: {
        details: { blocks: [{ id: 'b', ...KINDS[kind]?.(`Seen: {{${path}}}`) }] },
      },
    },
  });
  const passJson = {
    ...EVENT_PASS,
    ...c.pass,
    semantics: { ...EVENT_PASS.semantics, ...PATHS[path]?.(value) },
  };
  const content = paperContent({
    passJson: passJson as never,
    manifest: EVENT_MANIFEST as never,
    personalization: c.personal ?? {},
    design,
    scanCode: cred === 'scanCode' ? c.printed : 'SECRET-SCAN-CODE',
  });
  const scene = layoutScene({
    ...inputFor(EXTRAS, 'cr80'),
    content: { ...layoutContent(content, 'UTC'), brand: 'Northwind' },
    blocks: blockListsOf(design),
    credentials: {},
  });
  return scene.pages.flatMap((p) => words(p.items)).join('|');
}

describe('a blanked credential prints nowhere through block text', () => {
  it.each(Object.keys(KINDS))('%s draws a plain value on every path (control)', (kind) => {
    for (const path of Object.keys(PATHS))
      expect([
        kind,
        path,
        drawn(kind, path, 'scanCode', 'Plain value 12').replace(/\|/g, ' '),
      ]).toEqual([kind, path, expect.stringContaining('Seen: Plain value 12')]);
  });

  const cases = Object.keys(KINDS).flatMap((kind) =>
    Object.keys(PATHS).flatMap((path) =>
      Object.keys(CREDENTIALS).flatMap((cred) =>
        ['', 'Guest '].map((lead) => [kind, path, cred, lead] as const),
      ),
    ),
  );
  it.each(cases)('%s %s %s (lead %j)', (kind, path, cred, lead) => {
    const printed = CREDENTIALS[cred]?.printed ?? '';
    expect(drawn(kind, path, cred, `${lead}${printed}`)).not.toContain(printed);
  });
});
