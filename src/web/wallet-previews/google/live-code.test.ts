import { describe, expect, it } from 'vitest';
import {
  GOOGLE_HERO_LOCKUP,
  googleHeroInk,
  googleHeroLockupBox,
} from '../../../passkit/art/live-code-geometry.ts';
import { googleModel } from './model.ts';

const text = (value: string) => ({ defaultValue: { language: 'en', value } });
const base = { cardTitle: text('Northwind'), header: text('Ada') };

describe('Google LiveCode preview', () => {
  it('puts the LiveCode module first and flags the model', () => {
    const m = googleModel(
      'generic',
      {},
      {
        ...base,
        textModulesData: [
          { id: 'live-code', header: 'LiveCode', body: '1234 5678' },
          { id: 'tier', header: 'Tier', body: 'Plus' },
        ],
      },
    );
    expect(m.liveCode).toBe(true);
    expect(m.modules.map((x) => x.header)).toEqual(['LiveCode', 'Tier']);
  });

  it('is off without the module, or when it is not first', () => {
    const none = googleModel('generic', {}, { ...base, textModulesData: [{ id: 'a', body: 'x' }] });
    expect(none.liveCode).toBe(false);
    const late = googleModel(
      'generic',
      {},
      {
        ...base,
        textModulesData: [
          { id: 'a', body: 'x' },
          { id: 'live-code', body: 'y' },
        ],
      },
    );
    expect(late.liveCode).toBe(false);
  });

  it('draws the hero lockup at the compositor box, 16, 12', () => {
    const box = googleHeroLockupBox();
    expect(box).toMatchObject({ x: 16, y: 12, h: GOOGLE_HERO_LOCKUP.size });
    expect(googleHeroInk(0.1)).not.toEqual(googleHeroInk(0.9));
  });
});
