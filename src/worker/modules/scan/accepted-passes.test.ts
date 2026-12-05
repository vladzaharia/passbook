import { describe, expect, it } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { hasFrame } from '../../../passkit/print/frames.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import { PAPER_SCHEMA } from '../../../passkit/template/paper-schema.ts';
import { PAPER_SIZES } from '../../../passkit/template/paper-sizes.ts';
import { AcceptedPassesSchema } from '../../../shared/contracts/scan-accepted.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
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
  it('serves sample views with prints only where a design exists, never a holder or a live code', async () => {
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
    const byId = new Map(body.templates.map((t) => [t.id, t]));
    expect(byId.get(plain)?.prints).toEqual([]);
    expect(byId.get(card)?.prints.map((p) => p.kind)).toEqual(['card']);
    expect(byId.get(paper)?.prints.map((p) => p.kind)).toEqual(['paper']);
    const first = byId.get(plain);
    expect(first?.name).toBe('Plain');
    expect(first?.assetBase).toContain(`/accepted-passes/${plain}/assets`);
    expect(first?.colors.background).toBeTruthy();
    expect(text).not.toContain('Anna Popescu');
    expect(text).not.toContain(holder.scanCode ?? 'no-code');
    expect(text).not.toContain(holder.id);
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

  it('serves a sample image of an accepted template only', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Img', { actions: ACTIONS });
    const other = await kit.scanTemplate('Other', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    const ok = await kit.get(scanner.headers, `/accepted-passes/${id}/assets/icon.png`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    const notAccepted = await kit.get(scanner.headers, `/accepted-passes/${other}/assets/icon.png`);
    expect(notAccepted.status).toBe(404);
    const odd = await kit.get(scanner.headers, `/accepted-passes/${id}/assets/..%2Fx.txt`);
    expect(odd.status).toBe(404);
  });

  it('refuses customer, monitor and kiosk devices, and console sessions', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Gym', { actions: ACTIONS });
    for (const deviceRole of ['customer', 'monitor'] as const) {
      const device = await kit.scanner({ deviceRole, templateIds: [id] });
      expect((await kit.get(device.headers, '/accepted-passes')).status).toBe(403);
    }
    const kiosk = await pairKiosk(kit, id);
    expect((await kit.get(kiosk.headers, '/accepted-passes')).status).toBe(403);
    expect((await kit.get(kit.admin(), '/accepted-passes')).status).toBeGreaterThanOrEqual(400);
  });

  it('never shows another org its templates', async () => {
    const kit = await setupScanKit();
    const mine = await kit.scanTemplate('Mine', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [mine] });
    const foreign = await kit.scanTemplate('Theirs', { actions: ACTIONS });
    const res = await kit.get(scanner.headers, `/accepted-passes/${foreign}/assets/icon.png`);
    expect(res.status).toBe(404);
    const body = AcceptedPassesSchema.parse(
      await (await kit.get(scanner.headers, '/accepted-passes')).json(),
    );
    expect(body.templates.map((t) => t.id)).toEqual([mine]);
  });

  it('needs a device credential', async () => {
    const kit = await setupScanKit();
    expect((await kit.get({}, '/accepted-passes')).status).toBe(401);
  });
});
