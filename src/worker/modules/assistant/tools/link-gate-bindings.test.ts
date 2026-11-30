import { describe, expect, it } from 'vitest';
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
    expect(gate(draft, base)).toEqual(['https://evil.example']);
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
