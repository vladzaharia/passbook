import { describe, expect, it } from 'vitest';
import type { PrintLook } from './print-look.ts';
import { sampleBody } from './print-sample-body.ts';

const pass = { bg: '#111111', fg: '#ffffff', label: '#ff0000' };
const look = (p: Partial<PrintLook> = {}): PrintLook => ({
  faces: 'both',
  options: {},
  colours: { pass },
  ink: 'colour',
  logo: 'show',
  edits: new Map(),
  fields: {},
  ...p,
});

describe('sampleBody', () => {
  it('sends slot edits and their field values', () => {
    const body = sampleBody(
      'sig',
      'cr80',
      look({ edits: new Map([['title', { hide: true }]]), fields: { seat: 'A1', tags: ['x'] } }),
    );
    expect(body.edits).toEqual({ title: { hide: true } });
    expect(body.fields).toEqual({ seat: 'A1', tags: ['x'] });
  });

  it('sends back blocks as titled text, fields joined', () => {
    const body = sampleBody('sig', 'cr80', look(), [
      { title: 'Terms', text: 'No refunds' },
      { fields: ['seat', 'row'] },
    ] as never);
    expect(body.back).toEqual(['Terms: No refunds', 'seat row']);
  });

  it('omits edits and back when there are none', () => {
    const body = sampleBody('sig', 'cr80', look());
    expect(body).not.toHaveProperty('edits');
    expect(body).not.toHaveProperty('back');
  });
});
