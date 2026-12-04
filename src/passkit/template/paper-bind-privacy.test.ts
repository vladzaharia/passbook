import { describe, expect, it } from 'vitest';
import { resolvePaper } from './paper.ts';
import type { PaperContent } from './paper-content.ts';
import { paperContent } from './paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from './paper-fixtures.ts';

const SCAN = 'SCANCODE-1234567890';
const URL_CAP = 'https://x.test/p/abcdefghijklmnop12345';
const LOOKUP = 'TKT-LOOKUP-9999';
const SECRETS = [SCAN, LOOKUP, URL_CAP, 'abcdefghijklmnop12345'];

const SLOTS = ['s', 'a', 'b', 'c', 'd'].map((id) => ({ id }));

const contentFor = (custom: unknown, pass = EVENT_PASS) =>
  paperContent({
    slots: SLOTS,
    passJson: pass,
    manifest: EVENT_MANIFEST as never,
    personalization: {},
    design: resolvePaper({ schema: 1, size: 'a4', barcode: 'qr', custom }),
    scanCode: SCAN,
  });

const bound = (edit: unknown) => contentFor({ slots: { s: edit } }).bound ?? {};

describe('paper binding privacy', () => {
  it('never binds the scan code, serial or a barcode message in a text binding', () => {
    const pass = {
      ...EVENT_PASS,
      barcodes: [
        { format: 'PKBarcodeFormatQR', message: 'MSG-ABCDEFGH-1', messageEncoding: 'utf-8' },
      ],
      auxiliaryFields: [],
    } as never;
    const edits = [
      { text: SCAN },
      { text: `Code ${SCAN}` },
      { text: EVENT_PASS.serialNumber },
      { text: 'MSG-ABCDEFGH-1' },
    ];
    for (const edit of edits) {
      const out = contentFor({ slots: { s: edit } }, pass).bound ?? {};
      expect(JSON.stringify(out)).not.toMatch(/SCANCODE|MSG-ABCDEFGH/);
      expect(JSON.stringify(out)).not.toContain(EVENT_PASS.serialNumber);
    }
  });

  it('never binds a capability URL', () => {
    expect(bound({ text: URL_CAP })).toEqual({});
    expect(bound({ text: 'https://x.test/b/abcdefghijklmnop12345' })).toEqual({});
  });

  it.each([
    'https://x.test/preview/abcdefghijklmnop12345',
    'https://x.test/d/abcdefghijklmnopqrstuv',
    'https://x.test/wallet/v1/passes/pass.test/s-1',
    'https://x.test/j/abcdefghijklmnop12345/card/front',
  ])('never binds the capability URL %s', (url) => {
    expect(bound({ text: `Open ${url}` })).toEqual({});
  });

  it('binds ordinary text and a role', () => {
    expect(bound({ text: 'Hello' })).toEqual({ 'text:Hello': 'Hello' });
    expect(Object.keys(bound({ role: 'title' }))).toEqual(['role:title']);
  });

  it('leaves snapshot roles out', () => {
    expect(bound({ role: 'stamps' })).toEqual({});
    expect(bound({ role: 'balance' })).toEqual({});
  });
});

const withFields = (aux: { key: string; label: string; value: string }[]) =>
  ({
    ...EVENT_PASS,
    eventTicket: {
      ...(EVENT_PASS as unknown as { eventTicket: object }).eventTicket,
      auxiliaryFields: aux,
    },
  }) as never;

const fullContent = (paper: Record<string, unknown>, pass: unknown = EVENT_PASS) =>
  paperContent({
    slots: SLOTS,
    passJson: pass as never,
    manifest: EVENT_MANIFEST as never,
    personalization: { ticketNo: LOOKUP, name: 'Ada' },
    design: resolvePaper({ schema: 1, size: 'a4', barcode: 'qr', ...paper }),
    scanCode: SCAN,
  });

/** What the bindings, back blocks, terms, bring and array roles carry. */
const leaks = (c: PaperContent) => {
  const { bound, back, terms, bring, sessions, stops, days, mrz } = c;
  const json = JSON.stringify({ bound, back, terms, bring, sessions, stops, days, mrz });
  return SECRETS.filter((s) => json.includes(s));
};

describe('paper render-time credential guard', () => {
  const slot = (edit: unknown, pass?: unknown) =>
    fullContent({ custom: { slots: { s: edit } } }, pass);
  const URL_FIELD = withFields([
    { key: 'link', label: 'Link', value: URL_CAP },
    { key: 'sessions', label: 'Sessions', value: `Talk A;Pickup ${LOOKUP};Talk B ${URL_CAP}` },
    { key: 'stops', label: 'Stops', value: `Gate 1\nDesk ${SCAN}\nGate 2` },
    { key: 'lk', label: 'Lookup', value: LOOKUP },
  ]);

  it('field bindings', () => {
    expect(leaks(slot({ field: 'link' }, URL_FIELD))).toEqual([]);
    expect(leaks(slot({ field: 'lk' }, URL_FIELD))).toEqual([]);
  });

  it('expr bindings, including the lookup input', () => {
    expect(leaks(slot({ expr: '{{ticketNo}}' }))).toEqual([]);
    expect(leaks(slot({ expr: 'Ref {{ticketNo}}' }))).toEqual([]);
    expect(Object.keys(slot({ expr: '{{ticketNo}}' }).bound ?? {})).toEqual([]);
    expect(slot({ expr: '{{name}}' }).bound).toEqual({ 'expr:{{name}}': 'Ada' });
  });

  it('role bindings', () => {
    const c = fullContent(
      {
        terms: `See ${URL_CAP}`,
        bring: `Code {{ticketNo}}\nPhoto ID`,
        custom: {
          slots: {
            a: { role: 'terms' },
            b: { role: 'bring' },
            c: { role: 'sessions' },
            d: { role: 'stops' },
          },
        },
      },
      URL_FIELD,
    );
    expect(leaks(c)).toEqual([]);
    expect(c.bound?.['role:bring']).toContain('Photo ID');
  });

  it('back text and fields blocks', () => {
    const c = fullContent(
      {
        back: [
          { text: `Ref {{ticketNo}}\nSafe line` },
          { fields: ['link', 'lk'] },
          { text: `Open ${URL_CAP}` },
        ],
      },
      URL_FIELD,
    );
    expect(leaks(c)).toEqual([]);
    expect(c.back?.[0]?.lines).toEqual(['Safe line']);
  });

  it('terms and bring, from the design and the pass', () => {
    const c = fullContent(
      { terms: 'Ticket {{ticketNo}} applies', bring: 'Show {{ticketNo}}\nPhoto ID' },
      URL_FIELD,
    );
    expect(leaks(c)).toEqual([]);
    expect(c.terms).toBeUndefined();
    expect(c.bring).toContain('Photo ID');
    expect(leaks(fullContent({ terms: `Read ${URL_CAP}` }))).toEqual([]);
  });

  it('sessions and stops items', () => {
    const c = fullContent({}, URL_FIELD);
    expect(c.sessions).toEqual(['Talk A']);
    expect(c.stops).toEqual(['Gate 1', 'Gate 2']);
    expect(leaks(c)).toEqual([]);
  });

  it('text bindings with a credential', () => {
    expect(leaks(slot({ text: `Code ${LOOKUP}` }))).toEqual([]);
  });
});

describe('which slots bind', () => {
  const content = (custom: unknown, slots: { id: string; bind?: never }[]) =>
    paperContent({
      slots,
      passJson: EVENT_PASS,
      manifest: EVENT_MANIFEST as never,
      personalization: {},
      design: resolvePaper({ schema: 1, size: 'a4', barcode: 'qr', custom }),
      scanCode: SCAN,
    });

  it('an edit of an unknown slot id binds nothing', () => {
    const c = content({ slots: { gone: { text: 'Old' } } }, [{ id: 'title' }]);
    expect(c.bound).toBeUndefined();
  });

  it('the design binding of a slot is used, and an edit of that slot wins', () => {
    const slots = [{ id: 'title', bind: { role: 'title' } as never }];
    expect(Object.keys(content({}, slots).bound ?? {})).toEqual(['role:title']);
    const edited = content({ slots: { title: { text: 'Mine' } } }, slots);
    expect(Object.keys(edited.bound ?? {})).toEqual(['text:Mine']);
  });

  it('hide drops the design binding too', () => {
    const slots = [{ id: 'title', bind: { role: 'title' } as never }];
    expect(content({ slots: { title: { hide: true } } }, slots).bound).toBeUndefined();
  });
});
