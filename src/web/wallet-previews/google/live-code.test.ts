import { describe, expect, it } from 'vitest';
import { GOOGLE_LIVE_CODE_MODULE_ID } from '../../../shared/copy/live-code.ts';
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
          { id: GOOGLE_LIVE_CODE_MODULE_ID, header: 'LiveCode', body: '1234 5678' },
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
          { id: GOOGLE_LIVE_CODE_MODULE_ID, body: 'y' },
        ],
      },
    );
    expect(late.liveCode).toBe(false);
  });
});
