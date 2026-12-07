import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { placeStampArt } from '../../../../web/admin/templates/designer/stamp-art.ts';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { placeImage } from '../../../designer-ops/images.ts';
import { lesson } from './lesson.ts';

const steps = lesson.chapters.flatMap((c) => c.steps);

describe('design-a-pass', () => {
  it('is five chapters that sum to its minutes', () => {
    expect(lesson.id).toBe('design-a-pass');
    expect(lesson.chapters).toHaveLength(5);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('needs a capability and the template kit, never a role', () => {
    expect(lesson.needs.caps).toEqual(['templates:author']);
    expect(lesson.chapters[0]?.needs).toEqual(['template']);
  });

  const snap = (over: Partial<Snapshot>): Snapshot => ({
    route: { id: '/admin/o/$orgId/templates/$templateId_/design', params: {} },
    clicked: new Set(),
    fields: {},
    open: [],
    entities: {},
    refs: { kit: { template: 'tpl1' }, context: {}, made: {} },
    next: false,
    ...over,
  });
  const save = steps.at(-1)?.check;
  const row = {
    id: 'tpl1:v2',
    templateId: 'tpl1',
    tier: true,
    tierBound: true,
    memberTier: true,
    goal: 10,
  };
  const ok = (rows: Record<string, unknown>[]) => {
    if (!save) throw new Error('no save step');
    return evaluate(save, snap({ entities: { 'template-version': rows } })).ok;
  };

  it('ticks Save on a version with the Tier field, the bound input and goal 10', () => {
    expect(ok([row])).toBe(true);
  });

  it('does not tick on a version that misses any change, or on another template', () => {
    expect(ok([])).toBe(false);
    expect(ok([{ ...row, tier: false }])).toBe(false);
    expect(ok([{ ...row, tierBound: false }])).toBe(false);
    expect(ok([{ ...row, memberTier: false }])).toBe(false);
    expect(ok([{ ...row, goal: 9 }])).toBe(false);
    expect(ok([{ ...row, templateId: 'other' }])).toBe(false);
  });

  it('checks the colors by the typed value, not by name', () => {
    const fix = steps.find((s) => s.title === 'Fix it')?.check;
    if (!fix) throw new Error('no fix step');
    const fields = (v: string) => ({ 'dz-color-text': { value: v, checked: false } });
    expect(evaluate(fix, snap({ fields: fields('#fff0d0') })).ok).toBe(false);
    expect(evaluate(fix, snap({ fields: fields('#2b1d0e') })).ok).toBe(true);
  });

  it('reads the logo draft: added, undone, redone', () => {
    const by = (title: string) => {
      const c = steps.find((s) => s.title === title)?.check;
      if (!c) throw new Error(title);
      return c;
    };
    const logo = (v: string) => snap({ fields: { 'dz-image-logo': { value: v, checked: false } } });
    expect(evaluate(by('Logo'), logo('')).ok).toBe(false);
    expect(evaluate(by('Logo'), logo('logo@3x.png')).ok).toBe(true);
    expect(evaluate(by('Undo'), logo('logo@3x.png')).ok).toBe(false);
    expect(evaluate(by('Undo'), logo('')).ok).toBe(true);
    expect(evaluate(by('Redo'), logo('')).ok).toBe(false);
    expect(evaluate(by('Redo'), logo('logo@3x.png')).ok).toBe(true);
  });

  it('ticks Expiry only on a filled date', () => {
    const c = steps.find((s) => s.title === 'Expiry')?.check;
    if (!c) throw new Error('no expiry step');
    const date = (v: string) => snap({ fields: { 'dz-expiry': { value: v, checked: false } } });
    expect(evaluate(c, date('')).ok).toBe(false);
    expect(evaluate(c, date('2027-01-31T09:00')).ok).toBe(true);
  });

  it('ships practice images the designer accepts', () => {
    const read = (f: string) => new Uint8Array(readFileSync(`public/rehearsal/${f}`));
    const logo = placeImage('logo', read('corner-coffee-logo.png'));
    expect(logo).toMatchObject({ ok: true });
    if (logo.ok) expect(logo.warning).toBeUndefined();
    const art = placeStampArt('stamps/filled.png', read('corner-coffee-stamp.png'));
    expect(art).toMatchObject({ ok: true });
    if (art.ok) expect(art.warning).toBeUndefined();
  });

  it('ticks Stamp art on a replaced image and the barcode steps on clicks', () => {
    const by = (title: string) => {
      const c = steps.find((s) => s.title === title)?.check;
      if (!c) throw new Error(title);
      return c;
    };
    const art = (v: string) => snap({ fields: { 'dz-stamp-art': { value: v, checked: false } } });
    expect(evaluate(by('Stamp art'), art('')).ok).toBe(false);
    expect(evaluate(by('Stamp art'), art('stamps/filled.png')).ok).toBe(true);
    const barcode = by('Barcode');
    const alt = by('Alt text');
    expect(evaluate(barcode, snap({})).ok).toBe(false);
    expect(evaluate(barcode, snap({ clicked: new Set(['dz-section-barcode']) })).ok).toBe(true);
    expect(evaluate(alt, snap({})).ok).toBe(false);
    expect(evaluate(alt, snap({ clicked: new Set(['dz-barcode-alt']) })).ok).toBe(true);
  });
});
