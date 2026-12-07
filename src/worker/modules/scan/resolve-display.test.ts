import { describe, expect, it, vi } from 'vitest';
import type { ScanDisplayDoc } from '../../../passkit/template/scan-display/schema.ts';
import { authorizedDocument } from './display-document-policy.ts';
import type { Found } from './resolve.ts';
import { readDisplay, UNREADABLE_DISPLAY } from './resolve-display.ts';

const field = { id: 'f', type: 'field', label: 'Plan', value: 'x' };
const ctxOf = () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn(), child: vi.fn() },
});

describe('readDisplay', () => {
  it('an unknown top-level key reads closed and logs', () => {
    const ctx = ctxOf();
    const doc = readDisplay(ctx as never, 'org', {
      v: 1,
      header: {},
      stray: 1,
      panels: [{ id: 'p', rows: [field] }],
    });
    expect(doc).toEqual(UNREADABLE_DISPLAY);
    expect(ctx.log.warn).toHaveBeenCalledWith('scan.display_unreadable', {
      orgId: 'org',
      code: 'SCAN_DISPLAY_UNREADABLE',
    });
  });

  it('keeps the screen when one row is unknown', () => {
    const ctx = ctxOf();
    const doc = readDisplay(ctx as never, 'org', {
      v: 1,
      header: {},
      panels: [{ id: 'p', rows: [field, { id: 'z', type: 'hologram' }] }],
    });
    expect(doc?.panels?.[0]?.rows).toHaveLength(1);
  });

  it('is the closed screen and logged when unreadable, silent when absent', () => {
    const ctx = ctxOf();
    expect(readDisplay(ctx as never, 'org', undefined)).toBeUndefined();
    expect(ctx.log.warn).not.toHaveBeenCalled();
    expect(readDisplay(ctx as never, 'org', { v: 9 })).toBe(UNREADABLE_DISPLAY);
    expect(ctx.log.warn).toHaveBeenCalledWith('scan.display_unreadable', {
      orgId: 'org',
      code: 'SCAN_DISPLAY_UNREADABLE',
    });
  });
});

describe('authorizedDocument', () => {
  const selected: ScanDisplayDoc = {
    v: 1,
    photo: {},
    header: {},
    panels: [{ id: 'p', rows: [{ id: 'f', type: 'field', label: 'Plan', value: 'x' }] }],
  } as ScanDisplayDoc;
  const template = (display: unknown) => ({ manifest: { scan: { display } } });
  const foundOf = (activeDisplay: unknown): Found =>
    ({
      pass: { orgId: 'org' },
      passJson: {},
      template: template(selected),
      activePolicy: template(activeDisplay),
    }) as unknown as Found;

  it('keeps what the current document allows', () => {
    const out = authorizedDocument(
      ctxOf(),
      foundOf(selected),
      structuredClone(selected),
      'door',
      false,
      'ok',
    );
    expect(out.panels).toHaveLength(1);
    expect(out.photo).toBeDefined();
  });

  it('fails closed when the current document cannot be read', () => {
    const ctx = ctxOf();
    const out = authorizedDocument(
      ctx,
      foundOf({ v: 9 }),
      structuredClone(selected),
      'door',
      false,
      'ok',
    );
    expect(out.panels ?? []).toEqual([]);
    expect(out.photo).toBeUndefined();
    expect(ctx.log.warn).toHaveBeenCalled();
  });
});

describe('an unreadable stored screen at the door', () => {
  it('shows no panels and no photo', () => {
    const found = {
      pass: { orgId: 'org' },
      passJson: {},
      template: { manifest: { scan: { display: { v: 9 } } } },
    } as unknown as Found;
    const doc = readDisplay(ctxOf() as never, 'org', { v: 9 }) as ScanDisplayDoc;
    const out = authorizedDocument(ctxOf(), found, structuredClone(doc), 'door', false, 'ok');
    expect(out.panels ?? []).toEqual([]);
    expect(out.photo).toBeUndefined();
  });
});
