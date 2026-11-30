import { describe, expect, it } from 'vitest';
import { setup } from './prints-page-test-fixtures.ts';

type List = { size?: string; prints: { status: string; size?: string }[] };

describe('GET /prints reports the template size', () => {
  it('a cr80 pass has size with no print and on its active print', async () => {
    const { api, withPaper } = await setup();
    const pass = await withPaper({ schema: 1, size: 'cr80', barcode: 'qr' });
    const before = (await (await api('GET', `/passes/${pass.id}/prints`)).json()) as List;
    expect(before).toMatchObject({ size: 'cr80', prints: [] });
    await api('POST', `/passes/${pass.id}/prints`);
    const after = (await (await api('GET', `/passes/${pass.id}/prints`)).json()) as List;
    expect(after.size).toBe('cr80');
    expect(after.prints.find((p) => p.status === 'active')?.size).toBe('cr80');
  });
});
