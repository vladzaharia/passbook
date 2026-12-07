import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { recordedCheckIn } from './console-privacy-actions-test-fixtures.ts';
import {
  admin,
  fake,
  get,
  kit,
  privatePass,
  setupPrivacyKit,
  templateId,
} from './console-privacy-test-fixtures.ts';

setupPrivacyKit();

type Item = { id: string; kind?: string; at: number; [k: string]: unknown };
type Page = { items: Item[]; nextCursor: string | null };

async function seedIdentify(
  scannerId: string,
  passId: string | null,
  over: Partial<{ outcome: string; staffId: string }> = {},
) {
  const id = kit.fx.ids.id();
  const at = kit.clock.advance(1000);
  await run(
    kit.env.DB,
    `INSERT INTO scan_identifies (id, org_id, mode, scanner_id, actor_key, staff_id, pass_id, template_id,
       outcome, via, idempotency_key, at) VALUES (?, ?, 'live', ?, ?, ?, ?, ?, ?, 'lookup', ?, ?)`,
    [
      id,
      kit.org.id,
      scannerId,
      `scanner:${scannerId}`,
      over.staffId ?? null,
      passId,
      passId ? templateId : null,
      over.outcome ?? 'identified',
      kit.fx.ids.id(),
      at,
    ],
  );
  return { id, at };
}

async function read(path: string, headers: Record<string, string> = admin): Promise<Page> {
  const res = await get(path, headers);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}

async function setup() {
  const staff = await kit.staff('manager');
  const scanner = await kit.scanner({
    templateIds: [templateId],
    staffId: staff.id,
    settings: { staffSignIn: true },
  });
  const pass = await privatePass();
  return { staff, scanner, pass };
}

describe('GET /scans?kind=', () => {
  it('keeps scans only by default and lists identifies with names for admins', async () => {
    const { staff, scanner, pass } = await setup();
    const scan = await recordedCheckIn(scanner, pass.id);
    const one = await seedIdentify(scanner.id, pass.id, { staffId: staff.id });
    const q = `orgId=${kit.org.id}`;
    expect((await read(`?${q}`)).items.map((i) => i.id)).toEqual([scan.id]);
    const only = await read(`?${q}&kind=identify`);
    expect(only.items).toHaveLength(1);
    expect(only.items[0]).toMatchObject({
      id: one.id,
      kind: 'identify',
      outcome: 'identified',
      via: 'lookup',
      staffName: staff.name,
      scannerId: scanner.id,
    });
    expect(only.items[0]).toHaveProperty('passTitle');
  });

  it('merges both kinds newest first and pages them without gaps', async () => {
    const { scanner, pass } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push((await recordedCheckIn(scanner, pass.id)).id);
      ids.push((await seedIdentify(scanner.id, pass.id)).id);
    }
    const q = `orgId=${kit.org.id}&kind=all&limit=2`;
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const next: Page = await read(
        `?${q}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      seen.push(...next.items.map((i) => i.id));
      cursor = next.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual([...ids].reverse());
  });

  it('refuses a cursor from another kind', async () => {
    const { scanner, pass } = await setup();
    await seedIdentify(scanner.id, pass.id);
    await seedIdentify(scanner.id, pass.id);
    const q = `orgId=${kit.org.id}&limit=1`;
    const page = await read(`?${q}&kind=identify`);
    expect(page.nextCursor).toBeTruthy();
    const res = await get(`?${q}&kind=all&cursor=${encodeURIComponent(page.nextCursor ?? '')}`);
    expect(res.status).toBe(422);
  });

  it('gives an API key ids only, and honours the filters', async () => {
    const { scanner, pass } = await setup();
    const found = await seedIdentify(scanner.id, pass.id);
    await seedIdentify(scanner.id, null, { outcome: 'not_found' });
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:read'] });
    const feed = await read('?kind=identify', key);
    expect(feed.items).toHaveLength(2);
    for (const item of feed.items) {
      expect(item).not.toHaveProperty('staffName');
      expect(item).not.toHaveProperty('passTitle');
    }
    const one = await read(`?kind=identify&passId=${pass.id}`, key);
    expect(one.items.map((i) => i.id)).toEqual([found.id]);
    const none = await read('?kind=identify&eventId=missing', key);
    expect(none.items).toEqual([]);
  });

  it('refuses a key without scans:read', async () => {
    const res = await get(
      '?kind=identify',
      fake.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] }),
    );
    expect(res.status).toBe(403);
  });
});

describe('GET /scans/identifies/{id}', () => {
  it('returns one identify to a console member and 404s for unknown ids', async () => {
    const { scanner, pass } = await setup();
    const one = await seedIdentify(scanner.id, pass.id);
    const res = await get(`/identifies/${one.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: one.id, kind: 'identify' });
    expect((await get(`/identifies/${kit.fx.ids.id()}`)).status).toBe(404);
  });

  it('gives a scans:read key the key projection', async () => {
    const { scanner, pass } = await setup();
    const one = await seedIdentify(scanner.id, pass.id);
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:read'] });
    const res = await get(`/identifies/${one.id}`, key);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ id: one.id, kind: 'identify', scannerName: null });
    expect(body).not.toHaveProperty('staffName');
    expect(body).not.toHaveProperty('passTitle');
  });

  it('refuses a key without scans:read', async () => {
    const { scanner, pass } = await setup();
    const one = await seedIdentify(scanner.id, pass.id);
    const noScope = await get(
      `/identifies/${one.id}`,
      fake.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] }),
    );
    expect(noScope.status).toBe(403);
  });
});

describe('identify projection rules', () => {
  it('returns no scanner name to keys and no staff filter', async () => {
    const { staff, scanner, pass } = await setup();
    await seedIdentify(scanner.id, pass.id, { staffId: staff.id });
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:read'] });
    const feed = await read('?kind=identify', key);
    expect(feed.items.length).toBeGreaterThan(0);
    for (const item of feed.items) expect(item.scannerName).toBeNull();
    const byStaff = await get(`?kind=identify&staffId=${staff.id}`, key);
    if (byStaff.status === 200) expect(((await byStaff.json()) as Page).items).toEqual([]);
    else expect(byStaff.status).toBe(403);
    const admins = await read(`?orgId=${kit.org.id}&kind=identify&staffId=${staff.id}`);
    expect(admins.items.length).toBeGreaterThan(0);
    expect(admins.items[0]?.scannerName).toEqual(expect.any(String));
  });

  it('applies the pass filter after projection for keys', async () => {
    const { scanner, pass } = await setup();
    const mine = await seedIdentify(scanner.id, pass.id);
    for (let i = 0; i < 3; i++) await seedIdentify(scanner.id, null, { outcome: 'not_found' });
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:read'] });
    const page = await read(`?kind=identify&passId=${pass.id}&limit=1`, key);
    expect(page.items.map((i) => i.id)).toEqual([mine.id]);
  });

  it('hides names that are not plain text from console rows', async () => {
    const { staff, scanner, pass } = await setup();
    await run(kit.env.DB, 'UPDATE scan_staff SET name = ? WHERE id = ?', ['{{secret}}', staff.id]);
    await seedIdentify(scanner.id, pass.id, { staffId: staff.id });
    const rows = (await read(`?orgId=${kit.org.id}&kind=identify`)).items;
    const row = rows.find((i) => i.staffId === staff.id);
    expect(row?.staffName).toBeNull();
  });
});
