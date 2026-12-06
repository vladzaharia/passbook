import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { ScanManifest } from '../../../passkit/types.ts';
import { KioskConfigSchema } from '../../../shared/contracts/scan-kiosk.ts';
import {
  KIOSK_ACCEPTED_PASS_CAP,
  KioskScreenInfoSchema,
} from '../../../shared/contracts/scan-kiosk-screen.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

const SCAN: ScanManifest = {
  actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
};

beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  templateId = await kit.scanTemplate('Gym', SCAN);
});

const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  Promise.resolve(
    app.request(
      `${ORIGIN}/api/v1/scan${path}`,
      {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      kit.env,
      {
        waitUntil: () => undefined,
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext,
    ),
  );
const beat = (headers: Record<string, string>, over: Record<string, unknown> = {}) =>
  send('POST', '/kiosk/heartbeat', headers, { screen: 'home', camera: 'available', ...over });
const configOf = async (headers: Record<string, string>) => {
  const res = await send('GET', '/kiosk/config', headers);
  expect(res.status, await res.clone().text()).toBe(200);
  const text = await res.text();
  return { text, config: KioskConfigSchema.parse(JSON.parse(text)) };
};
describe('KioskConfig.screen', () => {
  it('has no ways before a heartbeat but still lists what the door accepts', async () => {
    const k = await pairKiosk(kit, templateId);
    const { config } = await configOf(k.headers);
    expect(config.screen).toMatchObject({
      media: ['wallet', 'print'],
      ways: [],
      more: 0,
      liveCodeMark: false,
    });
    expect(config.screen?.passes).toHaveLength(1);
  });

  it('leads with the forms and carries the pass looks, with no template id', async () => {
    const k = await pairKiosk(kit, templateId);
    await beat(k.headers);
    const { config, text } = await configOf(k.headers);
    const screen = KioskScreenInfoSchema.parse(config.screen);
    expect(screen.ways).toEqual(['camera']);
    expect(screen.media).toEqual(['wallet', 'print']);
    expect(screen.passes[0]).toMatchObject({
      name: expect.any(String),
      colors: { bg: expect.stringMatching(/^#[0-9a-f]{6}$/) },
      art: { logo: null, strip: null, background: null, icon: null },
    });
    expect(screen.passes[0]?.key).toMatch(/^[0-9a-f]{16}$/);
    expect(text).not.toContain(templateId);
  });

  it('keys differ per kiosk session and rev follows the content', async () => {
    const a = await pairKiosk(kit, templateId);
    const b = await pairKiosk(kit, templateId);
    await beat(a.headers);
    const first1 = (await configOf(a.headers)).config.screen;
    const again = (await configOf(a.headers)).config.screen;
    const other = (await configOf(b.headers)).config.screen;
    expect(again?.rev).toBe(first1?.rev);
    expect(other?.passes[0]?.key).not.toBe(first1?.passes[0]?.key);
    expect(other?.rev).not.toBe(first1?.rev);
  });

  it('drops an archived template and caps the list at 12 with the rest in more', async () => {
    const ids = [templateId];
    for (let i = 0; i < 13; i++) ids.push(await kit.scanTemplate(`Pass ${i}`, SCAN));
    const k = await pairKiosk(kit, templateId, {}, { templateIds: ids });
    await beat(k.headers);
    let screen = (await configOf(k.headers)).config.screen;
    expect(screen?.passes).toHaveLength(KIOSK_ACCEPTED_PASS_CAP);
    expect(screen?.more).toBe(2);
    await run(kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [ids[1] ?? '']);
    screen = (await configOf(k.headers)).config.screen;
    expect((screen?.passes.length ?? 0) + (screen?.more ?? 0)).toBe(13);
  });
});
