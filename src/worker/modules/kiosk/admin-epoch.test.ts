import { beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { first, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { KIOSK_PRESETS } from './presets.ts';
import { insertTemplate } from './refs-test-fixtures.ts';

const hook = vi.hoisted(() => ({ after: null as null | (() => Promise<void>) }));

vi.mock('../scan/repo-scanning-devices.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../scan/repo-scanning-devices.ts')>();
  return {
    ...real,
    scanningDeviceRows: async (...args: Parameters<typeof real.scanningDeviceRows>) => {
      const rows = await real.scanningDeviceRows(...args);
      await hook.after?.();
      return rows;
    },
    scanningDeviceRow: async (...args: Parameters<typeof real.scanningDeviceRow>) => {
      const row = await real.scanningDeviceRow(...args);
      await hook.after?.();
      return row;
    },
  };
});

const fx = scanningSessionsFixture();
const preset = KIOSK_PRESETS[0];
beforeAll(fx.setup);

const plan = (p: string) =>
  run(fx.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [p, fx.kit.org.id]);
const body = (over: Record<string, unknown> = {}) => ({
  deviceRole: 'kiosk',
  name: `Door ${crypto.randomUUID().slice(0, 6)}`,
  kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id, ...over },
});
const session = async () => {
  const res = await fx.call('POST', '/scanning-sessions', {
    orgId: fx.kit.org.id,
    name: `S${crypto.randomUUID().slice(0, 6)}`,
    timeZone: 'UTC',
  });
  return ((await res.json()) as { id: string }).id;
};
const kiosk = async (sid: string, over: Record<string, unknown> = {}) => {
  const res = await fx.call('POST', `/scanning-sessions/${sid}/devices`, body(over));
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
};
const settingsOf = async (id: string) =>
  JSON.parse(
    (
      await first<{ settings: string }>(
        fx.kit.env.DB,
        'SELECT settings FROM scanners WHERE id = ?',
        [id],
      )
    )?.settings ?? '{}',
  ) as { kiosk: { direction: string; help: { unstaffedText: string } } };
/** A concurrent edit of the kiosk: it commits once the reader has its snapshot. */
const concurrentEdit = (
  id: string,
  change: Record<string, unknown> = { direction: 'out' },
  /** Device reads to let pass first (the route reads the device before the service does). */
  skip = 0,
) => {
  let reads = 0;
  let done = false;
  hook.after = async () => {
    if (done || reads++ < skip) return;
    done = true;
    const stored = await settingsOf(id);
    await run(fx.kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ ...stored, kiosk: { ...stored.kiosk, ...change } }),
      id,
    ]);
  };
};

describe('kiosk edits against concurrent writes', () => {
  it('a session edit does not revert a kiosk edited after its device read', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s, { direction: 'in' });
    concurrentEdit(id);
    const res = await fx.call('PATCH', `/scanning-sessions/${s}`, {
      settings: { showPhoto: false },
    });
    hook.after = null;
    expect(res.status, await res.clone().text()).toBe(409);
    expect((await settingsOf(id)).kiosk.direction).toBe('out');
  });

  it('a session edit that leaves settings alone ignores a kiosk edited meanwhile', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s, { direction: 'in' });
    concurrentEdit(id);
    const res = await fx.call('PATCH', `/scanning-sessions/${s}`, { name: 'Renamed' });
    hook.after = null;
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await settingsOf(id)).kiosk.direction).toBe('out');
  });

  it('a settings edit does not revert a device switched to a kiosk after its read', async () => {
    await plan('business');
    const s = await session();
    const made = await fx.call('POST', `/scanning-sessions/${s}/devices`, {
      deviceRole: 'scan',
      surface: 'phone',
      name: `Staff ${crypto.randomUUID().slice(0, 6)}`,
    });
    expect(made.status, await made.clone().text()).toBe(201);
    const { id } = (await made.json()) as { id: string };
    let done = false;
    hook.after = async () => {
      if (done) return;
      done = true;
      await run(
        fx.kit.env.DB,
        "UPDATE scanners SET device_role = 'kiosk', settings = ? WHERE id = ?",
        [JSON.stringify({ kiosk: { direction: 'out' } }), id],
      );
    };
    const res = await fx.call('PATCH', `/scanning-sessions/${s}`, {
      settings: { showPhoto: false },
    });
    hook.after = null;
    expect(res.status, await res.clone().text()).toBe(409);
    expect((await settingsOf(id)).kiosk.direction).toBe('out');
  });

  it('a kiosk edit fails when the kiosk changed after its epoch was read', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s, { direction: 'in' });
    // The edit changes a field the PATCH does not set: only the epoch check can see it.
    concurrentEdit(id, { help: { unstaffedText: 'Ask inside.' } }, 1);
    const res = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: { hours: null, direction: 'both' },
    });
    hook.after = null;
    expect(res.status, await res.clone().text()).toBe(409);
    expect((await settingsOf(id)).kiosk.help.unstaffedText).toBe('Ask inside.');
  });

  it('a reload fails when the kiosk changed after its epoch was read', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s, { direction: 'in' });
    concurrentEdit(id);
    const res = await fx.call('POST', `/scanning-sessions/${s}/devices/${id}/reload`, {});
    hook.after = null;
    expect(res.status, await res.clone().text()).toBe(409);
    expect((await settingsOf(id)).kiosk.direction).toBe('out');
  });
});

describe('kiosk setting rules', () => {
  it('caps signature retention at the visitors days a legal hold suspends', async () => {
    await plan('business');
    await run(
      fx.kit.env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, 'retention.visitorsDays', '30', 1)",
      [`org:${fx.kit.org.id}`],
    );
    await run(
      fx.kit.env.DB,
      `INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at)
       VALUES (?, ?, NULL, 'platform', 'p', 'inquiry', 1)`,
      [crypto.randomUUID(), fx.kit.org.id],
    );
    clearSettingsCache(fx.kit.env.DB);
    const s = await session();
    const res = await fx.call(
      'POST',
      `/scanning-sessions/${s}/devices`,
      body({ signatureRetentionDays: 3650 }),
    );
    await expectProblem(res, 422, 'KIOSK_SIGNATURE_RETENTION');
    await run(
      fx.kit.env.DB,
      'UPDATE retention_holds SET released_at = 2 WHERE org_id = ? AND released_at IS NULL',
      [fx.kit.org.id],
    );
  });

  it('refuses a walk-in template that is archived', async () => {
    await plan('business');
    const s = await session();
    const tpl = await insertTemplate(fx.kit.env.DB, fx.kit.org.id);
    await run(fx.kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [tpl]);
    const res = await fx.call(
      'POST',
      `/scanning-sessions/${s}/devices`,
      body({
        entries: { ...preset?.settings.entries, walkIn: true },
        walkIn: {
          templateId: tpl,
          fields: [
            { key: 'firstName', required: true },
            { key: 'email', required: true },
          ],
          agreementIds: [],
          emailHost: false,
          handoff: 'qr',
        },
      }),
    );
    await expectProblem(res, 422, 'KIOSK_WALK_IN_TEMPLATE');
  });
});
