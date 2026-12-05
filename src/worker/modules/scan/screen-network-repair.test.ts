import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, deviceAs, path } = t;
beforeAll(() => t.setup('Repair'));

const LAN = ['203.0.113.0/24'];
const BAD = ['null', '"text"', '[1]', '7'];
const put = (id: string, body: object) => fx.call('PUT', `${path(id)}/network`, body);
const store = (id: string, raw: string) =>
  run(fx.kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [raw, id]);
const rawOf = async (id: string) =>
  (
    await first<{ settings: string }>(fx.kit.env.DB, 'SELECT settings FROM scanners WHERE id = ?', [
      id,
    ])
  )?.settings;
const ordinarySave = async (id: string) =>
  fx.call('PATCH', path(id), { overrides: {}, revision: await t.revisionOf(id) });

const name = (prefix: string, raw: string) => `${prefix}-${raw.length}-${raw.charCodeAt(1)}`;
const objectOf = async (id: string) => {
  const value: unknown = JSON.parse((await rawOf(id)) ?? '');
  expect(value !== null && typeof value === 'object' && !Array.isArray(value)).toBe(true);
  return value as { network?: { cidrs: string[] }; kiosk?: { network?: { cidrs: string[] } } };
};

describe('stored settings that are not an object', () => {
  it.each(BAD)(
    '%s: an ordinary save rewrites a Staff device and a screen as an object',
    async (raw) => {
      for (const type of ['scanner', 'monitor'] as const) {
        const id = await deviceAs(type, name(`save-${type}`, raw));
        await store(id, raw);
        const res = await ordinarySave(id);
        expect(res.status, await res.clone().text()).toBe(200);
        expect((await objectOf(id)).network).toBeUndefined();
      }
    },
  );

  it.each(BAD)('%s: a switch to kiosk works and carries nothing', async (raw) => {
    const id = await deviceAs('monitor', name('switch', raw));
    await store(id, raw);
    const res = await switchTo(id, 'kiosk');
    expect(res.status, await res.clone().text()).toBe(200);
    const stored = await objectOf(id);
    expect(stored.network).toBeUndefined();
    expect(stored.kiosk?.network?.cidrs ?? []).toEqual([]);
  });

  it.each(BAD)('%s: the network save replaces it and audits before null', async (raw) => {
    const id = await deviceAs('monitor', name('net', raw));
    await store(id, raw);
    expect((await put(id, { cidrs: LAN })).status).toBe(200);
    expect(JSON.parse((await rawOf(id)) ?? '')).toEqual({ network: { cidrs: LAN } });
    const audit = await first<{ detail: string }>(
      fx.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan.screen.network_update' AND target_id = ?",
      [id],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toEqual({ before: null, after: LAN });
    expect((await ordinarySave(id)).status).toBe(200);
    expect((await objectOf(id)).network).toEqual({ cidrs: LAN });
  });

  it.each(BAD)('%s: an explicit empty list is stored as an empty lock', async (raw) => {
    const id = await deviceAs('customer', name('empty', raw));
    await store(id, raw);
    expect((await put(id, { cidrs: [], previous: null })).status).toBe(200);
    expect(JSON.parse((await rawOf(id)) ?? '')).toEqual({ network: { cidrs: [] } });
  });
});
