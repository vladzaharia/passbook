import { describe, expect, it } from 'vitest';
import genericStarter from '../../../../../templates/starter-generic/wallet.template.json';
import posterStarter from '../../../../../templates/starter-poster-generic/wallet.template.json';
import { introducedTargets } from './link-gate.ts';

const none = { generic: {} };
const QR = { barcode: '*', prop: 'message' };
const FIELD = { field: 'promo' };
const manifest = (to: object, value: string, inputs: object = {}, lookups?: object) => ({
  inputs: { type: 'object', properties: inputs },
  sample: {},
  lookups,
  bindings: [{ to, value }],
});
const gate = (draft: unknown, base?: unknown, typed = '') =>
  introducedTargets(none, none, typed, { base, draft });
const str = (v: string) => ({ type: 'string', default: v });

describe('link gate: interpolated bindings', () => {
  it('catches a scheme built from an input default', () => {
    const value = '{{a}}://evil.example';
    expect(gate(manifest(QR, value, { a: str('https') }))).toContain(value);
  });
  it('catches an authority built from an input default', () => {
    const value = 'https:{{x}}';
    expect(gate(manifest(QR, value, { x: str('//evil.example') }))).toContain(value);
  });
  it('catches a scheme prefix in front of a bare host', () => {
    const value = '{{a}}evil.example/p';
    const out = gate(manifest(QR, value, { a: str('https://') }));
    expect(out).toEqual(expect.arrayContaining([value, 'https://evil.example/p']));
  });
  it('catches a target split across two inputs', () => {
    const value = '{{a}}{{b}}';
    const out = gate(manifest(QR, value, { a: str('https:'), b: str('//evil.example') }));
    expect(out).toEqual(expect.arrayContaining([value, 'https://evil.example']));
  });
  it('catches a scheme read from a lookup', () => {
    const value = '{{lookups.t.s}}://evil.example';
    expect(gate(manifest(QR, value, {}, { t: { s: 'https' } }))).toContain(value);
  });
  it('catches a url assembled in a text field', () => {
    const m = manifest(FIELD, 'Visit {{a}}://evil.example', { a: str('https') });
    expect(gate(m)).toEqual(['https://evil.example']);
  });
  it('catches a url in a lookup key rendered as JSON text', () => {
    const m = manifest(FIELD, '{{lookups.t}}', {}, { t: { 'https://evil.example': 1 } });
    expect(gate(m)).toEqual(['https://evil.example']);
  });
  it('catches a changed default behind a binding the base already had', () => {
    const value = '{{a}}{{b}}';
    const base = manifest(QR, value, { a: str('x'), b: str('y') });
    const draft = manifest(QR, value, { a: str('https:'), b: str('//evil.example') });
    expect(gate(draft, base)).toContain('https://evil.example');
  });
  it('falls back to the binding shape past 64 renderings', () => {
    const many = { type: 'string', enum: ['a', 'b', 'c', 'd', 'e'] };
    const m = manifest(FIELD, 'Go {{a}}{{b}}{{c}}', { a: many, b: many, c: many });
    expect(gate(m)).toEqual(['Go {{a}}{{b}}{{c}}']);
    expect(gate(manifest(FIELD, 'Hi {{a}} {{b}} {{c}}', { a: many, b: many, c: many }))).toEqual(
      [],
    );
  });
});

describe('link gate: legitimate bindings', () => {
  it('passes a base barcode binding the draft keeps', () => {
    const m = manifest(QR, '{{memberId}}', { memberId: str('M-1001') });
    expect(gate(m, m)).toEqual([]);
  });
  it('passes a new bare barcode binding with no target', () => {
    expect(gate(manifest(QR, '{{pass.scanCode}}'))).toEqual([]);
    expect(gate(manifest(QR, '{{memberId}}', { memberId: str('M-1001') }))).toEqual([]);
  });
  it('passes a member-typed url inside a text binding', () => {
    const m = manifest(FIELD, 'Order at https://acme.example/order, {{name}}', {
      name: str('Ann'),
    });
    expect(gate(m)).toEqual(['https://acme.example/order']);
    expect(gate(m, undefined, 'Link https://acme.example/order in the promo')).toEqual([]);
  });
  it('passes a barcode binding once the member confirms its text', () => {
    const value = 'https://acme.example/j?c={{pass.scanCode}}';
    expect(gate(manifest(QR, value))).toContain(value);
    expect(gate(manifest(QR, value), undefined, `Add these links: ${value}`)).toEqual([]);
  });
});

describe('link gate: schemeless, non-ASCII and opaque targets', () => {
  const back = (value: string) => ({ generic: { backFields: [{ key: 'b', value }] } });
  const qr = (message: string) => ({ barcodes: [{ format: 'PKBarcodeFormatQR', message }] });
  const pass = (p: unknown, typed = '') => introducedTargets(none, p, typed);
  it('catches a bare domain in text', () => {
    expect(pass(back('Verify your card at henrys-rewards.com/verify'))).toEqual([
      'https://henrys-rewards.com/verify',
    ]);
  });
  it('catches an IDN www host and an IDN email', () => {
    expect(pass(back('www.évil.com/x'))).toHaveLength(1);
    expect(pass(back('pay@évil.com'))).toEqual(['mailto:pay@évil.com']);
  });
  it('catches a full-width colon and ideographic dots', () => {
    expect(pass(back('https：//evil.com/x'))).toEqual(['https://evil.com/x']);
    expect(pass(back('Go to evil。com'))).toEqual(['https://evil.com']);
  });
  it('catches barcode payloads with a scheme and no //', () => {
    for (const m of [
      'WIFI:S:x;T:WPA;P:y;;',
      'javascript:alert(1)',
      'data:text/html;base64,PGgxPmhpPC9oMT4=',
      'intent:#Intent;scheme=x;end',
      'shortcuts:run',
    ])
      expect(pass(qr(m))).toEqual([m]);
  });
  it('passes a member-typed bare domain and an opaque payload the member typed or the base had', () => {
    expect(pass(back('Rewards at henrys-rewards.com'), 'link henrys-rewards.com')).toEqual([]);
    const wifi = 'WIFI:S:cafe;T:WPA;P:beans;;';
    expect(pass(qr(wifi), `QR for ${wifi}`)).toEqual([]);
    expect(introducedTargets(qr(wifi), qr(wifi), '')).toEqual([]);
    expect(pass(qr('MEMBER-0001'))).toEqual([]);
  });
});

describe('link gate: domains in prose', () => {
  const back = (value: string) => ({ generic: { backFields: [{ key: 'b', value }] } });
  const pass = (value: string) => introducedTargets(none, back(value), '');
  it('catches a domain right after a colon', () => {
    expect(pass('Support:evil.com/verify')).toEqual(['https://evil.com/verify']);
  });
  it('catches a domain after a slash or an underscore', () => {
    expect(pass('x/evil.com')).toEqual(['https://evil.com']);
    expect(pass('a_evil.com')).toEqual(['https://evil.com']);
  });
  it('reads through invisible characters', () => {
    expect(pass('evil­.com')).toEqual(['https://evil.com']);
    expect(pass('evil.c​om')).toEqual(['https://evil.com']);
    expect(pass('ev​il.com')).toEqual(['https://evil.com']);
  });
  it('catches a punycode TLD', () => {
    expect(pass('evil.xn--p1ai')).toEqual(['https://evil.xn--p1ai']);
  });
  it('leaves ordinary prose alone', () => {
    expect(pass('Hours: 9-5. Mon.–Fri. Seat 12, row 4. Price 3.50, e.g. a latte.')).toEqual([]);
  });
});

describe('link gate: domains next to braces, underscores and @', () => {
  const back = (value: string) => ({ generic: { backFields: [{ key: 'b', value }] } });
  const pass = (value: string) => introducedTargets(none, back(value), '');
  const EVIL = ['https://evil.com'];
  it('catches a domain inside or beside braces', () => {
    expect(pass('Visit {evil.com}')).toEqual(EVIL);
    expect(pass('Info{evil.com')).toEqual(EVIL);
    expect(pass('Visit evil.com}')).toEqual(EVIL);
  });
  it('catches a domain followed by an underscore', () => {
    expect(pass('evil.com_')).toEqual(EVIL);
    expect(pass('evil.com_x')).toEqual(EVIL);
  });
  it('catches a domain after a bare @', () => {
    expect(pass('Follow @evil.com')).toEqual(EVIL);
  });
  it('reads an email once and skips template paths', () => {
    expect(pass('Write name@example.com')).toEqual(['mailto:name@example.com']);
    const m = manifest(FIELD, 'Hi {{input.name}}, see {{pass.scanCode}}', {
      input: { type: 'string' },
    });
    expect(gate(m)).toEqual([]);
  });
});

describe('link gate: a free input stands for at least one character', () => {
  const free = { type: 'string' };
  it('catches a domain built on a free input', () => {
    const m = manifest(FIELD, 'Claim at {{memberId}}.evil.com', { memberId: free });
    expect(gate(m)).toEqual(['https://x.evil.com']);
    expect(gate(manifest(FIELD, '{{a}}{{b}}.com', { a: free, b: free }))).toEqual([
      'https://xx.com',
    ]);
  });
  it('leaves ordinary bindings alone', () => {
    expect(gate(manifest(FIELD, 'Hi {{input.name}}', { input: free }))).toEqual([]);
    expect(gate(manifest(FIELD, '{{pass.url}}'))).toEqual([]);
    expect(gate(manifest(FIELD, 'support@{{org.domain}}', { org: free }))).toEqual([]);
    expect(gate(manifest(FIELD, 'Visit {{site}}/tickets', { site: free }))).toEqual([]);
  });
  it('knows a domain binding the base already had', () => {
    const m = manifest(FIELD, 'Claim at {{memberId}}.example.com', { memberId: free });
    expect(gate(m, m)).toEqual([]);
  });
});

describe('link gate: mailto recipients in a query or a template path', () => {
  const anchor = (href: string) => ({
    generic: {
      backFields: [{ key: 'b', value: 'Help', attributedValue: `<a href="${href}">Help</a>` }],
    },
  });
  const pass = (href: string, base?: string) =>
    introducedTargets(base ? anchor(base) : none, anchor(href), '');
  it('catches a recipient built on a free input', () => {
    const to = { field: 'promo', prop: 'attributedValue' };
    const m = manifest(to, '<a href="mailto:{{a}}@evil.com">Contact</a>', {
      a: { type: 'string' },
    });
    expect(gate(m)).toContain('mailto:x@evil.com');
  });
  it('catches a recipient in the query', () => {
    const empty = 'mailto:?to=x@evil.com';
    expect(pass(empty)).toEqual([empty]);
    expect(pass(empty, empty)).toEqual([empty]);
    const ok = 'mailto:help@ok.example';
    expect(pass(`${ok}?cc=x@evil.com`, ok)).toEqual([`${ok}?cc=x@evil.com`]);
    expect(pass(`${ok}?BCC=X@evil.com`, ok)).toEqual([`${ok}?bcc=x@evil.com`]);
  });
  it('knows a mailto the base already had', () => {
    expect(pass('mailto:help@ok.example', 'mailto:help@ok.example')).toEqual([]);
  });
});

describe('link gate: an address inside tel: and sms:', () => {
  const anchor = (href: string) => ({
    generic: {
      backFields: [{ key: 'b', value: 'Text', attributedValue: `<a href="${href}">Text us</a>` }],
    },
  });
  const pass = (href: string, base?: string) =>
    introducedTargets(base ? anchor(base) : none, anchor(href), '');
  it('catches an address where the base had a template path', () => {
    expect(pass('sms:x@evil.com', 'sms:{{phone}}')).toEqual(['sms:x@evil.com']);
  });
  it('catches an address added to a known number', () => {
    expect(pass('sms:+15550100@evil.com', 'sms:+15550100')).toEqual(['sms:+15550100@evil.com']);
    expect(pass('sms:15550100,x@evil.com', 'sms:+15550100')).toEqual(['sms:15550100,x@evil.com']);
  });
  it('shows the address, not just the scheme', () => {
    expect(pass('sms:x@evil.com')).toEqual(['sms:x@evil.com']);
    expect(pass('sms:/open?addresses=x@evil.com')).toEqual(['sms:/open?addresses=x@evil.com']);
  });
  it('reads a template path with inner spaces', () => {
    expect(pass('mailto:{{ a }}@evil.com')).toEqual(['mailto:x@evil.com']);
  });
  it('knows a number or template path the base already had', () => {
    expect(pass('sms:{{ phone }}', 'sms:{{phone}}')).toEqual([]);
    expect(pass('tel:+1-555-010-0199', 'tel:+15550100199')).toEqual([]);
  });
  it('leaves the shipped starters clean when kept', () => {
    for (const m of [genericStarter, posterStarter]) expect(gate(m, m)).toEqual([]);
  });
});
