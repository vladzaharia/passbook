import { describe, expect, it } from 'vitest';
import { resolvePaper } from './paper.ts';
import { paperContent } from './paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from './paper-fixtures.ts';

const bound = (text: string, scanCode = 'SECRET-SCAN-CODE') => {
  const design = resolvePaper({
    schema: 1,
    size: 'a4',
    barcode: 'qr',
    blocks: { regions: { details: { blocks: [{ id: 'n', kind: 'note', text }] } } },
  });
  return paperContent({
    passJson: EVENT_PASS,
    manifest: EVENT_MANIFEST as never,
    personalization: {},
    design,
    scanCode,
  }).bound;
};

describe('roles a block text reads', () => {
  it('are bound with no slot naming them', () => {
    const b = bound('{{holder.name}} {{event.venue}} {{event.start|date}}');
    expect(Object.keys(b ?? {}).filter((k) => k.startsWith('role:'))).toEqual(
      expect.arrayContaining(['role:holder', 'role:venue', 'role:start']),
    );
  });
  it('are not bound when the text reads none', () => {
    expect(bound('hello')?.['role:holder']).toBeUndefined();
  });
  it('pass the credential guard like a slot role', () => {
    const b = bound('{{holder.name}}', 'Ada Lovelace');
    expect(b?.['role:holder']).toBeUndefined();
  });
});
