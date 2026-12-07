import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth, makeOrg } from '../../../../test/helpers/index.ts';
import type { ScanManifest } from '../../../passkit/types.ts';
import { KioskConfigSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { ACCEPTED_PASS_CAP, ScreenInfoSchema } from '../../../shared/contracts/scan-screen.ts';
import { createApp } from '../../app.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import * as builder from '../passes/builder.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import * as sessions from '../scan/repo-scanning-sessions.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { activeOrgTemplates } from './repo-config-screen.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

// A release makes an unshared platform template visible to its org, so a hidden one has none.
const NO_RELEASE = { releaseModes: [] } as const;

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
      marks: [],
      liveCodeMark: false,
    });
    expect(config.screen?.passes).toHaveLength(1);
  });

  it('marks LiveCode only when a rolling template accepts the live kind', async () => {
    const rolling = await kit.scanTemplate('Rolling', { ...SCAN, rolling: { interval: 300 } });
    const typedOnly = await kit.scanTemplate('Typed only', {
      ...SCAN,
      rolling: { interval: 300 },
      acceptedCodes: ['typed'],
    });
    const mark = async (id: string) => {
      const k = await pairKiosk(kit, id);
      return (await configOf(k.headers)).config.screen?.liveCodeMark;
    };
    expect(await mark(rolling)).toBe(true);
    expect(await mark(typedOnly)).toBe(false);
    expect(await mark(templateId)).toBe(false);
  });

  it('leads with the forms and carries the pass looks, with no template id', async () => {
    const k = await pairKiosk(kit, templateId);
    await beat(k.headers);
    const { config, text } = await configOf(k.headers);
    const screen = ScreenInfoSchema.parse(config.screen);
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

  it('hashes a body without LiveCode to the rev it had before the mark existed', async () => {
    const k = await pairKiosk(kit, templateId);
    await beat(k.headers);
    const { text } = await configOf(k.headers);
    const { rev, ...body } = JSON.parse(text).screen;
    expect(body.liveCodeMark).toBe(false);
    // The wire fills the default in; the rev is of the body as built, with no key when false.
    delete body.liveCodeMark;
    const expected = (
      await keyedDigest(kit.env, 'kiosk.screen-rev.v1', JSON.stringify(body))
    ).slice(0, 16);
    expect(rev).toBe(expected);
  });

  it('drops an archived template and caps the list at 12 with the rest in more', async () => {
    const ids = [templateId];
    for (let i = 0; i < 13; i++) ids.push(await kit.scanTemplate(`Pass ${i}`, SCAN));
    const k = await pairKiosk(kit, templateId, {}, { templateIds: ids });
    await beat(k.headers);
    let screen = (await configOf(k.headers)).config.screen;
    expect(screen?.passes).toHaveLength(ACCEPTED_PASS_CAP);
    expect(screen?.more).toBe(2);
    await run(kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [ids[1] ?? '']);
    screen = (await configOf(k.headers)).config.screen;
    expect((screen?.passes.length ?? 0) + (screen?.more ?? 0)).toBe(13);
  });

  it('counts a pass that cannot be resolved in more', async () => {
    const ids = [templateId];
    for (let i = 0; i < 3; i++) ids.push(await kit.scanTemplate(`Pass ${i}`, SCAN));
    const k = await pairKiosk(kit, templateId, {}, { templateIds: ids });
    const real = builder.resolveTemplate;
    const spy = vi
      .spyOn(builder, 'resolveTemplate')
      .mockImplementation((ctx, orgId, id) =>
        id === ids[1] ? Promise.reject({ status: 404 }) : real(ctx, orgId, id),
      );
    try {
      const screen = (await configOf(k.headers)).config.screen;
      expect(screen?.passes).toHaveLength(3);
      expect(screen?.more).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('fills the list past a pass that cannot be resolved', async () => {
    const ids = [templateId];
    for (let i = 0; i < 13; i++) ids.push(await kit.scanTemplate(`Pass ${i}`, SCAN));
    const k = await pairKiosk(kit, templateId, {}, { templateIds: ids });
    const real = builder.resolveTemplate;
    const spy = vi
      .spyOn(builder, 'resolveTemplate')
      .mockImplementation((ctx, orgId, id) =>
        id === ids[1] ? Promise.reject({ status: 404 }) : real(ctx, orgId, id),
      );
    try {
      const screen = (await configOf(k.headers)).config.screen;
      expect(screen?.passes).toHaveLength(ACCEPTED_PASS_CAP);
      expect(screen?.more).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('accept-all query puts the org templates before platform ones', async () => {
    const platform = await kit.scanTemplate('A platform', SCAN);
    const own = await kit.scanTemplate('Z own', SCAN);
    await run(kit.env.DB, 'UPDATE templates SET org_id = NULL, shared = 1 WHERE id = ?', [
      platform,
    ]);
    const rows = await activeOrgTemplates(kit.env.DB, kit.org.id);
    const ids = rows.map((r) => r.id);
    expect(ids.indexOf(own)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(own)).toBeLessThan(ids.indexOf(platform));
  });

  describe('scope', () => {
    const noIds = (text: string, ...ids: string[]) => {
      for (const id of ids) expect(text).not.toContain(id);
    };
    const mutate = async (id: string, set: string) => {
      const other = await makeOrg(kit.fx);
      await run(kit.env.DB, `UPDATE templates SET ${set.replace('OTHER', other.id)} WHERE id = ?`, [
        id,
      ]);
    };

    it('leaves out another org, a blueprint and an unshared platform template', async () => {
      const foreign = await kit.scanTemplate('Foreign', SCAN);
      const blueprint = await kit.scanTemplate('Blueprint', SCAN);
      const hidden = await kit.scanTemplate('Hidden', SCAN, NO_RELEASE);
      const k = await pairKiosk(
        kit,
        templateId,
        {},
        { templateIds: [templateId, foreign, blueprint, hidden] },
      );
      await mutate(foreign, "org_id = 'OTHER'");
      await mutate(blueprint, 'blueprint = 1');
      await mutate(hidden, 'org_id = NULL, shared = 0');
      const { config, text } = await configOf(k.headers);
      expect(config.screen?.passes.length ?? 0).toBeLessThanOrEqual(1);
      noIds(text, templateId, foreign, blueprint, hidden);
    });

    it('lists a shared platform template and not an unshared one', async () => {
      const shared = await kit.scanTemplate('Shared', SCAN);
      const hidden = await kit.scanTemplate('Hidden', SCAN, NO_RELEASE);
      const k = await pairKiosk(kit, templateId, {}, { templateIds: [shared, hidden] });
      await mutate(shared, 'org_id = NULL, shared = 1');
      await mutate(hidden, 'org_id = NULL, shared = 0');
      const { config, text } = await configOf(k.headers);
      expect(config.screen?.passes.length ?? 0).toBeLessThanOrEqual(1);
      noIds(text, shared, hidden);
    });

    it('lists an event-only door by the event templates', async () => {
      const other = await kit.scanTemplate('Event pass', SCAN);
      const event = await kit.event({ templateIds: [other] });
      const k = await pairKiosk(kit, templateId, {}, { templateIds: [], eventId: event.id });
      const { config, text } = await configOf(k.headers);
      expect(config.screen?.passes).toHaveLength(1);
      noIds(text, other, templateId, event.id);
    });

    it('does not widen a restricted door that has accept-all on', async () => {
      const extra = await kit.scanTemplate('Extra', SCAN);
      const k = await pairKiosk(
        kit,
        templateId,
        {},
        { templateIds: [templateId], settings: { acceptAllTemplates: true } },
      );
      const { config, text } = await configOf(k.headers);
      expect(config.screen?.passes).toHaveLength(1);
      noIds(text, extra, templateId);
    });

    it('accept-all lists the org and shared platform templates only', async () => {
      const foreign = await kit.scanTemplate('Foreign', SCAN);
      const hidden = await kit.scanTemplate('Hidden', SCAN, NO_RELEASE);
      const blueprint = await kit.scanTemplate('Blueprint', SCAN);
      const shared = await kit.scanTemplate('Shared', SCAN, {
        passStyle: { description: 'Shared pass' },
      });
      await mutate(foreign, "org_id = 'OTHER'");
      await mutate(hidden, 'org_id = NULL, shared = 0');
      await mutate(blueprint, 'blueprint = 1');
      await mutate(shared, 'org_id = NULL, shared = 1');
      const k = await pairKiosk(
        kit,
        templateId,
        {},
        { templateIds: [], settings: { acceptAllTemplates: true } },
      );
      // The database outlives each test, so earlier tests' platform templates are still listed; they
      // resolve to nothing here yet crowd the 12-pass cap in tie order. Retire them.
      await run(
        kit.env.DB,
        `UPDATE templates SET status = 'archived' WHERE org_id IS NULL AND id NOT IN (?, ?)`,
        [shared, kit.template.id],
      );
      const { config, text } = await configOf(k.headers);
      // The org's own first, then the platform's by name: Gym, Shared, then the kit's template.
      expect(config.screen?.passes.map((p) => p.name)).toEqual([
        'Test pass',
        'Shared pass',
        'Test pass',
      ]);
      noIds(text, templateId, foreign, hidden, blueprint, shared);
    });

    it('returns the config without a screen when the build fails', async () => {
      const k = await pairKiosk(kit, templateId);
      const spy = vi.spyOn(builder, 'resolveTemplate').mockRejectedValue(new Error('boom'));
      try {
        const { config } = await configOf(k.headers);
        expect(config.screen).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });
  });
});

describe('KioskConfig.hours', () => {
  it('stays 200 with hours unset when the session hours are corrupt', async () => {
    const k = await pairKiosk(kit, templateId, { hours: null });
    const spy = vi
      .spyOn(sessions, 'scanningSessionForDevice')
      .mockResolvedValue({ hours: '{not json' } as Awaited<
        ReturnType<typeof sessions.scanningSessionForDevice>
      >);
    try {
      const { config } = await configOf(k.headers);
      expect(config.hours).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});
