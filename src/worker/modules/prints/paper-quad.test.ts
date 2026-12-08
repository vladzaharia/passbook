import { describe, expect, it } from 'vitest';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { GUEST_CODE_SENTINEL, QUAD_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { printPageModel } from './page.ts';
import { paperTicket } from './paper.ts';
import { pdfText } from './pdf-read.ts';
import { doorSecrets } from './pdf-spec-secrets.ts';
import { setup } from './prints-page-test-fixtures.ts';

const QUAD_PASS = {
  ...(EVENT_PASS as unknown as Record<string, unknown>),
  eventTicket: {
    ...(EVENT_PASS as unknown as { eventTicket: Record<string, unknown> }).eventTicket,
    auxiliaryFields: [
      { key: 'order', label: 'Order', value: 'A-1042' },
      { key: 'quad-code', label: 'QuadCode', value: '' },
    ],
  },
} as unknown as PassJson;

/** Every form a QuadCode can take in text: spaced, unspaced, either case. */
const formsOf = (q: string) => [q, q.replace(/\s/g, '')];
const hasCode = (haystack: string, q: string) =>
  formsOf(q).some((f) => haystack.toLowerCase().includes(f.toLowerCase()));

describe('a print never carries the pass QuadCode', () => {
  it('prints nothing for a quad-code field, in the content or the PDF secrets, and keeps its own code', async () => {
    const { kit, api, withPaper } = await setup();
    const pass = await withPaper(
      { schema: 1, size: 'a4', barcode: 'qr', fields: ['quad-code'] },
      {
        passJson: QUAD_PASS,
        manifest: {
          bindings: [
            ...(EVENT_MANIFEST as unknown as TemplateManifest).bindings,
            { to: { field: 'quad-code' }, value: '{{pass.quadCode}}' },
          ],
        } as Partial<TemplateManifest>,
      },
    );
    const ctx = jobCtxOf(kit);
    const row = await getPass(kit.env.DB, pass.id);
    if (!row) throw new Error('pass missing');
    const passQ = await quadCodeOfPass(ctx, row);
    expect(passQ).toMatch(/^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/);

    const minted = await api('POST', `/passes/${pass.id}/prints`);
    expect(minted.status).toBeLessThan(300);
    for (const audience of ['holder', 'staff'] as const) {
      const ticket = await paperTicket(ctx, row, audience);
      expect(ticket).not.toBeNull();
      const content = JSON.stringify(ticket?.content);
      expect(hasCode(content, passQ as string)).toBe(false);
      for (const sentinel of [
        QUAD_CODE_SENTINEL,
        GUEST_CODE_SENTINEL,
        '[[pb-quad-code]]',
        '[[pb-guest-code]]',
      ])
        expect(content).not.toContain(sentinel);
    }
    const secrets = JSON.stringify(await doorSecrets(ctx, row));
    expect(hasCode(secrets, passQ as string)).toBe(false);
    expect(secrets).not.toContain(QUAD_CODE_SENTINEL);

    const model = await printPageModel(ctx, row, 'staff');
    if (model.state !== 'ready') throw new Error('print not ready');
    expect(model.quad).toMatch(/^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/);
    expect(model.quad).not.toBe(passQ);

    const html = await (
      await kit.api(`/passes/${pass.id}/print`, { headers: kit.auth.admin() })
    ).text();
    const pdfRes = await kit.api(`/passes/${pass.id}/print/pdf`, { headers: kit.auth.admin() });
    expect(pdfRes.status).toBe(200);
    const bytes = new Uint8Array(await pdfRes.arrayBuffer());
    const rendered = [html, new TextDecoder('latin1').decode(bytes), await pdfText(bytes)];
    for (const out of rendered) {
      expect(hasCode(out, passQ as string)).toBe(false);
      for (const placeholder of ['[[pb-quad-code]]', '[[pb-guest-code]]'])
        expect(out).not.toContain(placeholder);
    }
  });
});
