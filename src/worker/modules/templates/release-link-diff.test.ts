import { describe, expect, it } from 'vitest';
import type { PassJson } from '../../../passkit/types.ts';
import { linkChanges } from './release-link-diff.ts';

const pass = (over: Record<string, unknown> = {}): PassJson =>
  ({
    formatVersion: 1,
    generic: { backFields: [{ key: 'a', value: 'plain' }] },
    ...over,
  }) as unknown as PassJson;
const side = (over: Record<string, unknown> = {}, manifest?: unknown) => ({
  passJson: pass(over),
  manifest,
});
const back = (value: string) => ({ generic: { backFields: [{ key: 'a', value }] } });
const attr = (href: string) => ({
  generic: { backFields: [{ key: 'a', value: 'x', attributedValue: `<a href="${href}">Pay</a>` }] },
});

describe('linkChanges', () => {
  it('is empty when nothing actionable changed', () => {
    expect(
      linkChanges(side(back('see https://a.example/x')), side(back('see https://a.example/x'))),
    ).toEqual([]);
  });

  it('shows an attributedValue href swap as was and now', () => {
    expect(
      linkChanges(side(attr('https://real.example/pay')), side(attr('https://real-example.pay/'))),
    ).toEqual([
      {
        label: 'URL',
        kind: 'changed',
        from: 'https://real.example/pay',
        to: 'https://real-example.pay',
      },
    ]);
  });

  it('lists added and removed URLs', () => {
    const r = linkChanges(side(back('https://a.example')), side(back('https://b.example')));
    expect(r).toEqual([
      { label: 'URL', kind: 'changed', from: 'https://a.example', to: 'https://b.example' },
    ]);
    expect(linkChanges(null, side(back('https://b.example')))[0]).toMatchObject({
      kind: 'added',
      from: null,
    });
    expect(linkChanges(side(back('https://b.example')), side(back('none')))[0]).toMatchObject({
      kind: 'removed',
      to: null,
    });
  });

  it('shows email and phone changes', () => {
    const r = linkChanges(
      side(back('mail a@one.example or call +1 206 555 0100')),
      side(back('mail a@two.example or call +1 206 555 0199')),
    );
    expect(r.map((c) => [c.label, c.kind, c.from, c.to])).toEqual([
      ['Email', 'changed', 'mailto:a@one.example', 'mailto:a@two.example'],
      ['Phone', 'changed', expect.stringContaining('tel:'), expect.stringContaining('tel:')],
    ]);
  });

  it('shows a URL barcode and a featured action', () => {
    const r = linkChanges(
      side({
        barcodes: [{ format: 'PKBarcodeFormatQR', message: 'https://a.example/t' }],
        featuredActions: [{ url: 'https://a.example/go' }],
      }),
      side({
        barcodes: [{ format: 'PKBarcodeFormatQR', message: 'https://evil.example/t' }],
        featuredActions: [{ url: 'https://evil.example/go' }],
      }),
    );
    expect(r.map((c) => [c.label, c.kind])).toEqual([
      ['Barcode URL', 'changed'],
      ['Action URL', 'changed'],
    ]);
  });

  it('shows what a barcode or action binding reads', () => {
    const m = (b: string, a: string) => ({
      bindings: [
        { to: { barcode: 0 }, value: b },
        { to: { action: 'pay', prop: 'url' }, value: a },
      ],
    });
    const r = linkChanges(
      side({}, m('{{ticketId}}', '{{payUrl}}')),
      side({}, m('{{otherId}}', '{{payUrl}}')),
    );
    expect(r).toEqual([
      { label: 'Barcode 0 reads', kind: 'changed', from: '{{ticketId}}', to: '{{otherId}}' },
    ]);
    const added = linkChanges(side({}, { bindings: [] }), side({}, m('{{x}}', '{{y}}')));
    expect(added.map((c) => [c.label, c.kind])).toEqual([
      ['Barcode 0 reads', 'added'],
      ['Action pay url reads', 'added'],
    ]);
  });

  it('shows appLaunchURL and event URL keys', () => {
    const r = linkChanges(
      side({ appLaunchURL: 'app://a', accessibilityURL: 'https://a.example' }),
      side({ appLaunchURL: 'app://b' }),
    );
    expect(r).toEqual([
      { label: 'App URL', kind: 'changed', from: 'app://a', to: 'app://b' },
      { label: 'accessibilityURL', kind: 'removed', from: 'https://a.example', to: null },
    ]);
  });
});
