import { beforeAll, describe, expect, it } from 'vitest';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import {
  DISPLAY_TPL,
  personInside,
  station,
  trackedZone,
  useKit,
} from './occupancy/whos-in-test-fixtures.ts';
import { key } from './test-kit.ts';

const sources = import.meta.glob(['./**/*.ts', '!./**/*.test.ts', '!./**/*-test-*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  useKit(kit);
  tpl = await kit.scanTemplate('Gym', DISPLAY_TPL as never);
});

describe('no acting monitor (SD12)', () => {
  it('no scan module code reads deskActions or screenActions', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const hits = Object.entries(sources)
      .filter(([, text]) => /deskActions|screenActions/.test(text))
      .map(([file]) => file);
    expect(hits).toEqual([]);
  });

  it('a monitor token never acts, whatever its settings say and whoever is signed in', async () => {
    const pool = await trackedZone();
    const place = `zone:${pool.id}`;
    const p = await personInside(tpl, 'Stays In', [place]);
    const monitor = await kit.scanner({
      deviceRole: 'monitor',
      templateIds: [tpl],
      settings: { deskActions: true, staffSignIn: true, roleWithoutSignIn: 'desk' } as never,
    });
    const staff = await kit.staff('manager');
    const { run } = await import('../../platform/db.ts');
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ? WHERE id = ?',
      [staff.id, kit.clock.now(), kit.clock.now(), monitor.id],
    );
    for (const [path, body] of [
      ['/mark-out', { idempotencyKey: key(), passId: p.id, place }],
      ['/overrides', { idempotencyKey: key(), overrideOf: 'x' }],
    ] as const) {
      const res = await kit.post(monitor.headers, path, body);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).toContain('SCREEN_ONLY');
    }
    const list = await kit.get(monitor.headers, '/live/inside');
    expect(list.status).toBe(403);
    expect(await list.text()).toContain('SCREEN_ONLY');
    const signedIn = await station([tpl], [pool.id], { signedIn: true });
    expect((await kit.get(signedIn.headers, '/live/inside')).status).toBe(200);
  });
});
