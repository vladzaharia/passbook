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

const CREDENTIAL = '40012345';

/** Each channel that carries a pass field onto a printed block: the field's key and the block that draws it. */
const CHANNELS: Record<string, { key: string; block: object }> = {
  'fields.* binding': { key: 'order', block: { kind: 'note', text: 'Seen: {{fields.order}}' } },
  'list role extras': { key: 'order', block: { kind: 'list', role: 'extras' } },
  'list role sessions': { key: 'sessions', block: { kind: 'list', role: 'sessions' } },
  'list role stops': { key: 'stops', block: { kind: 'list', role: 'stops' } },
  'columns source fields': { key: 'order', block: { kind: 'columns', source: 'fields' } },
};

/** The production path with the engine's credential list EMPTY: only the binder's guard stands. */
function drawn(channel: string, value: string): string {
  const c = CHANNELS[channel];
  if (!c) throw new Error(channel);
  const design = resolvePaper({
    schema: 1,
    size: 'a4',
    barcode: 'qr',
    fields: ['order', 'level'],
    blocks: { regions: { details: { blocks: [{ id: 'b', ...c.block }] } } },
  });
  const passJson = {
    ...EVENT_PASS,
    eventTicket: {
      ...EVENT_PASS.eventTicket,
      auxiliaryFields: [
        { key: 'order', label: 'Order', value: c.key === 'order' ? value : 'A-1042' },
        ...(c.key === 'order' ? [] : [{ key: c.key, label: 'List', value }]),
      ],
    },
  };
  const content = paperContent({
    passJson: passJson as never,
    manifest: EVENT_MANIFEST as never,
    personalization: { ticketNo: Number(CREDENTIAL) },
    design,
    scanCode: 'SECRET-SCAN-CODE',
  });
  const scene = layoutScene({
    ...inputFor(EXTRAS, 'cr80'),
    content: { ...layoutContent(content, 'UTC'), brand: 'Northwind' },
    blocks: blockListsOf(design),
    credentials: {},
  });
  return scene.pages.flatMap((p) => words(p.items)).join('|');
}

describe('a credential in a pass field prints nowhere through list and field blocks', () => {
  it.each(Object.keys(CHANNELS))('%s draws a plain value (control)', (channel) => {
    expect(drawn(channel, 'Plain value 12')).toContain('Plain value 12');
  });

  const cases = Object.keys(CHANNELS).flatMap((channel) =>
    [CREDENTIAL, `Member ${CREDENTIAL}`, `${CREDENTIAL} (row 4)`].map((v) => [channel, v] as const),
  );
  it.each(cases)('%s with %j', (channel, value) => {
    expect(drawn(channel, value)).not.toContain(CREDENTIAL);
  });
});
