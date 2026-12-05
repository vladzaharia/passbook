import { describe, expect, it } from 'vitest';
import { saveOrgSettings, TEST_NOW } from '../../../../test/helpers/index.ts';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { hasFrame } from '../../../passkit/print/frames.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import { PAPER_SCHEMA } from '../../../passkit/template/paper-schema.ts';
import { PAPER_SIZES } from '../../../passkit/template/paper-sizes.ts';
import { AcceptedPassesSchema } from '../../../shared/contracts/scan-accepted.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import type { FormsData } from '../../../web/pass-forms/index.ts';
import { formsOf } from '../../../web/scan/accepted/model.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';
import { setupScanKit } from './test-kit.ts';

const ACTIONS = [{ id: 'enter', label: 'Check in', kind: 'check_in' as const }];
const pick = (card: boolean) => {
  for (const size of PAPER_SIZES) {
    const design = PRINT_DESIGNS.find((d) => hasFrame(d, size));
    if (design && isCard(formatOf(size)) === card)
      return { schema: PAPER_SCHEMA, barcode: 'qr', design: design.id, size };
  }
  throw new Error('no design');
};

describe('GET /scan/accepted-passes', () => {
  it('serves what SK13 draws: prints only where a design exists, never a holder or a live code', async () => {
    const kit = await setupScanKit();
    const plain = await kit.scanTemplate('Plain', { actions: ACTIONS });
    const card = await kit.scanTemplate('Card', { actions: ACTIONS }, { paper: pick(true) });
    const paper = await kit.scanTemplate('Paper', { actions: ACTIONS }, { paper: pick(false) });
    const scanner = await kit.scanner({ templateIds: [plain, card, paper] });
    const holder = await kit.scanPass(plain, { memberName: 'Anna Popescu' });

    const res = await kit.get(scanner.headers, '/accepted-passes');
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = AcceptedPassesSchema.parse(JSON.parse(text));
    expect(body.mode).toBe('live');
    expect(body.timeZone).toBe('UTC');
    expect(body.org.name).toBeTruthy();
    const byId = new Map(body.templates.map((t) => [t.id, t]));
    expect(byId.get(plain)?.card).toBeUndefined();
    expect(byId.get(plain)?.paper).toBeUndefined();
    expect(byId.get(card)?.card?.code).toBe(DEMO_PRINT_CODE);
    expect(byId.get(card)?.paper).toBeUndefined();
    expect(byId.get(paper)?.paper?.code).toBe(DEMO_PRINT_CODE);
    expect(byId.get(paper)?.card).toBeUndefined();
    expect(byId.get(plain)?.name).toBe('Plain');

    expect(text).not.toContain('Anna Popescu');
    expect(text).not.toContain(holder.scanCode ?? 'no-code');
    expect(text).not.toContain(holder.id);
    expect(text).not.toContain('authenticationToken');
    expect(text).not.toContain('webServiceURL');
    expect(text).not.toContain('"scanCode"');
    expect(text).toContain(PREVIEW_SCAN_CODE);
  });

  it('passes through SK13 formsOf: wallet, email and page always, card and paper with a design', async () => {
    const kit = await setupScanKit();
    const plain = await kit.scanTemplate('Plain', { actions: ACTIONS });
    const card = await kit.scanTemplate('Card', { actions: ACTIONS }, { paper: pick(true) });
    const paper = await kit.scanTemplate('Paper', { actions: ACTIONS }, { paper: pick(false) });
    const scanner = await kit.scanner({ templateIds: [plain, card, paper] });
    const body = AcceptedPassesSchema.parse(
      await (await kit.get(scanner.headers, '/accepted-passes')).json(),
    );
    const forms = new Map(
      body.templates.map((t) => {
        const data: FormsData = {
          org: body.org,
          template: t.name,
          holder: body.holder,
          passJson: t.passJson,
          view: t.view,
          now: new Date(body.now),
          timeZone: body.timeZone,
          ...(t.card ? { card: { ...t.card, assets: t.card.assets } as never } : {}),
          ...(t.paper ? { paper: { ...t.paper, assets: t.paper.assets } as never } : {}),
        };
        return [t.id, formsOf(data)];
      }),
    );
    expect(forms.get(plain)).toEqual(['wallet', 'email', 'page']);
    expect(forms.get(card)).toEqual(['wallet', 'email', 'page', 'card']);
    expect(forms.get(paper)).toEqual(['wallet', 'email', 'page', 'paper']);
  });

  it('draws in the org zone, and Seattle time when it has none, never UTC', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Zone', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    for (const [zone, want] of [
      ['Europe/Berlin', 'Europe/Berlin'],
      [null, DEFAULT_TIME_ZONE],
    ] as const) {
      await saveOrgSettings(kit.env.DB, kit.org.id, { 'org.timeZone': zone }, TEST_NOW);
      const body = AcceptedPassesSchema.parse(
        await (await kit.get(scanner.headers, '/accepted-passes')).json(),
      );
      expect(body.timeZone).toBe(want);
    }
  });

  it('serves the same feed in Test mode', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate(
      'Both',
      { actions: ACTIONS },
      { releaseModes: ['live', 'test'] },
    );
    const scanner = await kit.scanner({ templateIds: [id], mode: 'test' });
    const res = await kit.get(scanner.headers, '/accepted-passes');
    expect(res.status).toBe(200);
    const body = AcceptedPassesSchema.parse(await res.json());
    expect(body.mode).toBe('test');
    expect(body.templates.map((t) => t.id)).toEqual([id]);
  });

  it('versions every image URL and caches the image for a day', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Img', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    const text = await (await kit.get(scanner.headers, '/accepted-passes')).text();
    const urls = text.match(/\/api\/v1\/scan\/accepted-passes\/[^"]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/\?v=[^"]+$/);
    const ok = await kit.get(scanner.headers, `/accepted-passes/${id}/assets/icon.png`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.headers.get('cache-control')).toBe('private, max-age=86400, immutable');
  });

  it('needs a device credential', async () => {
    const kit = await setupScanKit();
    expect((await kit.get({}, '/accepted-passes')).status).toBe(401);
  });
});
