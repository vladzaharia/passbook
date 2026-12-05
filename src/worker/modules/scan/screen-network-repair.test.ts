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
const codeOf = async (res: Response) => ((await res.clone().json()) as { code?: string }).code;
const ordinarySave = async (id: string) =>
  fx.call('PATCH', path(id), { overrides: {}, revision: await t.revisionOf(id) });

describe('a screen whose stored settings are not an object', () => {
  it.each(BAD)('%s: the ordinary save refuses, the network save repairs it', async (raw) => {
    const id = await deviceAs('monitor', `repair-${raw.length}-${raw.charCodeAt(1)}`);
    await store(id, raw);
    const refused = await ordinarySave(id);
    expect(refused.status).toBe(422);
    expect(await codeOf(refused)).toBe('SCREEN_SETTINGS_INVALID');
    expect((await rawOf(id)) ?? '').toBe(raw);

    const fixed = await put(id, { cidrs: LAN });
    expect(fixed.status, await fixed.clone().text()).toBe(200);
    expect(JSON.parse((await rawOf(id)) ?? '')).toEqual({ network: { cidrs: LAN } });
    const audit = await first<{ detail: string }>(
      fx.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan.screen.network_update' AND target_id = ?",
      [id],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toEqual({ before: null, after: LAN });
    const saved = await ordinarySave(id);
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(JSON.parse((await rawOf(id)) ?? '').network).toEqual({ cidrs: LAN });
  });

  it.each(BAD)('%s: an explicit empty list is stored as an empty lock', async (raw) => {
    const id = await deviceAs('customer', `repair-empty-${raw.length}-${raw.charCodeAt(1)}`);
    await store(id, raw);
    expect((await put(id, { cidrs: [], previous: null })).status).toBe(200);
    expect(JSON.parse((await rawOf(id)) ?? '')).toEqual({ network: { cidrs: [] } });
  });

  it.each(BAD)('%s: a type switch does not repair it', async (raw) => {
    const id = await deviceAs('monitor', `switch-${raw.length}-${raw.charCodeAt(1)}`);
    await store(id, raw);
    for (const type of ['kiosk'] as const) {
      const res = await switchTo(id, type);
      expect(res.status, `${type} ${await res.clone().text()}`).toBeGreaterThanOrEqual(400);
      expect(await rawOf(id)).toBe(raw);
    }
  });
});
