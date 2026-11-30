import { PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { PT } from '../prints/pdf-kit.ts';
import { readPdf } from '../prints/pdf-read.ts';
import { pdfKit } from '../prints/pdf-test-fixtures.ts';
import { CAL_QR_TAG } from './calibration.ts';
import {
  calibrationLayout,
  DOT_MM,
  PAGE_MM,
  QR_DOTS,
  QR_MODULES,
  quietMm,
  SAFE_MM,
  safeMarks,
} from './calibration-layout.ts';

const URL_ = '/print-designs/calibration.pdf';

const contentOf = async (bytes: Uint8Array): Promise<string> =>
  (await readPdf(bytes))[0]?.content ?? '';
const bytesOf = async (res: Response) => new Uint8Array(await res.arrayBuffer());

describe('calibration card', () => {
  it('is for whoever may print passes for the org', async () => {
    const { kit } = await pdfKit();
    const url = `/orgs/${kit.org.id}${URL_}?size=cr80`;
    const ask = (headers?: Record<string, string>) =>
      kit.api(url, headers ? { headers } : undefined);
    expect((await ask()).status).toBe(401);
    // An org admin (also how a platform admin reaches it, through their own org).
    expect((await ask(kit.auth.admin())).status).toBe(200);
    // A member without the print right, a person outside the org, and a holder's email session.
    const reader = await makeUser(kit.fx);
    const invitation = kit.fx.ids.id();
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, '["read_only"]', ?, ?, ?, ?)`,
      [invitation, kit.org.id, reader.primaryEmail, kit.fx.ids.token(), now, now + 3600_000, now],
    );
    await run(
      kit.env.DB,
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
       VALUES (?, ?, ?, ?, '["read_only"]', ?)`,
      [kit.fx.ids.id(), kit.org.id, reader.id, invitation, now],
    );
    const member = await makeSession(kit.fx, { userId: reader.id });
    expect((await ask({ ...member.headers, origin: 'https://wallet.test' })).status).toBe(403);
    expect((await ask(kit.auth.user())).status).toBe(403);
    const holder = await makeSession(kit.fx, { userId: 'admin-1', amr: 'magic_link' });
    expect((await ask({ ...holder.headers, origin: 'https://wallet.test' })).status).toBe(403);
    // Keys follow the pass print routes: passes:write of the same org.
    const key = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['passes:write'] });
    expect((await ask(key)).status).toBe(200);
    const readKey = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] });
    expect((await ask(readKey)).status).toBe(403);
    const other = await kit.auth.apiKey({
      orgId: (await makeOrg(kit.fx)).id,
      scopes: ['passes:write'],
    });
    expect((await ask(other)).status).toBe(403);
  });

  it('refuses a missing or unknown size', async () => {
    const { kit } = await pdfKit();
    for (const q of ['', '?size=a4', '?size=cr80x'])
      expect(
        (await kit.api(`/orgs/${kit.org.id}${URL_}${q}`, { headers: kit.auth.admin() })).status,
      ).toBe(422);
  });

  it.each(['cr80', 'cr80p'] as const)(
    'draws %s at the card size with its viewer preferences',
    async (size) => {
      const { kit } = await pdfKit();
      const res = await kit.api(`/orgs/${kit.org.id}${URL_}?size=${size}`, {
        headers: kit.auth.admin(),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      const bytes = await bytesOf(res);
      const doc = await PDFDocument.load(bytes);
      const page = doc.getPage(0);
      expect(doc.getPageCount()).toBe(1);
      const { width, height } = page.getSize();
      expect(width).toBeCloseTo(PAGE_MM[size].w * PT, 2);
      expect(height).toBeCloseTo(PAGE_MM[size].h * PT, 2);
      const prefs = doc.catalog.lookup(PDFName.of('ViewerPreferences'));
      expect(String(prefs)).toContain('/PrintScaling /None');
      expect(String(prefs)).toContain('/PickTrayByPDFSize true');
    },
  );

  it.each(['cr80', 'cr80p'] as const)(
    'puts three symbols and both blacks on the page (%s)',
    async (size) => {
      const { kit } = await pdfKit();
      const text = await contentOf(
        await bytesOf(
          await kit.api(`/orgs/${kit.org.id}${URL_}?size=${size}`, { headers: kit.auth.admin() }),
        ),
      );
      expect(text.match(new RegExp(`/${CAL_QR_TAG}\\s+BMC`, 'g'))).toHaveLength(3);
      expect(text).toMatch(/\b0 g\b/);
      expect(text).toMatch(/\b0\.078\d* g\b/);
    },
  );
});

describe('calibration symbols', () => {
  it.each(['cr80', 'cr80p'] as const)(
    'draw every module corner on a whole dot (%s)',
    async (size) => {
      const { kit } = await pdfKit();
      const content = await contentOf(
        await bytesOf(
          await kit.api(`/orgs/${kit.org.id}${URL_}?size=${size}`, { headers: kit.auth.admin() }),
        ),
      );
      const blocks = [...content.matchAll(new RegExp(`/${CAL_QR_TAG}\\s+BMC([\\s\\S]*?)EMC`, 'g'))];
      expect(blocks).toHaveLength(3);
      const h = PAGE_MM[size].h;
      for (const [i, block] of blocks.entries()) {
        const points = [...(block[1] ?? '').matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]\b/g)];
        expect(points.length).toBeGreaterThan(50);
        const unit = (QR_DOTS[i] ?? 1) * DOT_MM;
        const onGrid = (dots: number) => Math.abs(dots - Math.round(dots)) < 0.01;
        for (const m of points) {
          expect(onGrid(Number(m[1]) / PT / DOT_MM)).toBe(true);
          expect(onGrid((h - Number(m[2]) / PT) / DOT_MM)).toBe(true);
        }
        const xs = points.map((m) => Number(m[1]) / PT);
        expect((Math.max(...xs) - Math.min(...xs)) / unit).toBeCloseTo(QR_MODULES, 1);
      }
    },
  );
});

describe('calibration layout', () => {
  it.each(['cr80', 'cr80p'] as const)(
    'keeps every symbol on the 1/300 in grid and inside the safe zone (%s)',
    (size) => {
      const layout = calibrationLayout(size);
      expect(layout.qr.map((q) => q.dots)).toEqual([...QR_DOTS]);
      for (const q of layout.qr) {
        expect(Number.isInteger(q.x)).toBe(true);
        expect(Number.isInteger(q.y)).toBe(true);
        const side = QR_MODULES * q.dots * DOT_MM;
        expect(q.x * DOT_MM).toBeGreaterThanOrEqual(SAFE_MM);
        expect(q.x * DOT_MM + side).toBeLessThanOrEqual(layout.page.w - SAFE_MM);
        expect(q.y * DOT_MM + side).toBeLessThanOrEqual(layout.page.h - SAFE_MM);
        expect(q.y * DOT_MM - quietMm(q.dots)).toBeGreaterThanOrEqual(layout.punch.h - 1e-6);
        expect(q.labelY).toBeGreaterThanOrEqual(q.y * DOT_MM + side + quietMm(q.dots));
      }
    },
  );

  it.each(['cr80', 'cr80p'] as const)(
    'keeps every quiet zone clear of other symbols, patches and labels (%s)',
    (size) => {
      const l = calibrationLayout(size);
      type B = { x: number; y: number; w: number; h: number };
      const hit = (a: B, b: B) =>
        a.x < b.x + b.w - 1e-6 &&
        b.x < a.x + a.w - 1e-6 &&
        a.y < b.y + b.h - 1e-6 &&
        b.y < a.y + a.h - 1e-6;
      const symbol = (q: (typeof l.qr)[0]): B => {
        const s = QR_MODULES * q.dots * DOT_MM;
        return { x: q.x * DOT_MM, y: q.y * DOT_MM, w: s, h: s };
      };
      const label = (q: (typeof l.qr)[0]): B => ({ x: q.x * DOT_MM, y: q.labelY, w: 8, h: 2.2 });
      for (const q of l.qr) {
        const s = symbol(q);
        const m = quietMm(q.dots);
        const zone = { x: s.x - m, y: s.y - m, w: s.w + 2 * m, h: s.h + 2 * m };
        const others = [
          ...l.qr.filter((o) => o !== q).flatMap((o) => [symbol(o), label(o)]),
          l.black,
          l.dark,
          l.punch,
          { ...l.title, w: 22, h: 2 },
        ];
        for (const o of others) expect(hit(zone, o)).toBe(false);
      }
      const marks = [...l.qr.map(label), l.black, l.dark, { ...l.title, w: 22, h: 2 }];
      for (const [i, a] of marks.entries())
        for (const b of marks.slice(i + 1))
          if (a !== l.black || b !== l.dark) expect(hit(a, b)).toBe(false);
    },
  );

  it.each(['cr80', 'cr80p'] as const)(
    'marks the safe zone at its corners only, clear of every box, and keeps the punch box on the page (%s)',
    (size) => {
      const l = calibrationLayout(size);
      const { w, h } = l.page;
      expect(l.punch.y).toBeGreaterThanOrEqual(0);
      expect(l.punch.x + l.punch.w).toBeLessThanOrEqual(w);
      const marks = safeMarks(l.page);
      expect(marks).toHaveLength(8);
      for (const [x1, y1, x2, y2] of marks) {
        for (const [x, y] of [
          [x1, y1],
          [x2, y2],
        ] as const) {
          expect(x).toBeGreaterThanOrEqual(SAFE_MM - 1e-6);
          expect(x).toBeLessThanOrEqual(w - SAFE_MM + 1e-6);
          expect(y).toBeGreaterThanOrEqual(SAFE_MM - 1e-6);
          expect(y).toBeLessThanOrEqual(h - SAFE_MM + 1e-6);
        }
        const [minX, maxX] = [Math.min(x1, x2), Math.max(x1, x2)];
        const [minY, maxY] = [Math.min(y1, y2), Math.max(y1, y2)];
        const boxes = [
          l.punch,
          l.black,
          l.dark,
          ...l.qr.map((q) => {
            const m = quietMm(q.dots);
            const s = QR_MODULES * q.dots * DOT_MM;
            return { x: q.x * DOT_MM - m, y: q.y * DOT_MM - m, w: s + 2 * m, h: s + 2 * m };
          }),
        ];
        for (const b of boxes)
          expect(minX < b.x + b.w && b.x < maxX && minY < b.y + b.h && b.y < maxY).toBe(false);
      }
    },
  );
});
