import { beforeAll, describe, expect, it } from 'vitest';
import type { KitPrintRequest } from '../../../shared/contracts/scan-practice.ts';
import { run } from '../../platform/db.ts';
import { admitsJson } from '../scan/admits.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { acceptedForms } from './staff-kit-forms.ts';
import { loadDoorInput } from './staff-kit-session.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const CHECK_IN = { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] };
const PAPER = { schema: 1, size: 'letter', barcode: 'qr', kind: 'pickup', ink: 'mono' };

async function setting(scope: string, key: string, value: unknown) {
  const db = fixture.kit.env.DB;
  await run(
    db,
    'INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)',
    [scope, key, JSON.stringify(value), 'test', 1],
  );
  clearSettingsCache(db);
}

async function paperOn(templateId: string) {
  const { kit } = fixture;
  await run(
    kit.env.DB,
    `INSERT OR REPLACE INTO template_channel_policies (org_id, mode, template_id, channels, updated_by, updated_at)
     VALUES (?, 'live', ?, '{"paper":"on"}', 'test', 1)`,
    [kit.org.id, templateId],
  );
}

const forms = (ids: readonly string[] | null) =>
  acceptedForms(fixture.kit.ctx, fixture.kit.org.id, 'live', ids);

describe('accepted forms under the channel policy', () => {
  it('names Paper and the print signals only while printing is on for the org', async () => {
    const { kit } = fixture;
    const tpl = await kit.scanTemplate('Pickup', CHECK_IN as never, { paper: PAPER });
    await paperOn(tpl);
    await setting('platform', 'print.enabled', true);
    expect(await forms([tpl])).toEqual({
      forms: ['wallet', 'page', 'paper'],
      printDesign: true,
      pickup: true,
    });
    await setting(`org:${kit.org.id}`, 'channels.blocked', ['paper']);
    expect(await forms([tpl])).toEqual({
      forms: ['wallet', 'page'],
      printDesign: false,
      pickup: false,
    });
    await setting(`org:${kit.org.id}`, 'channels.blocked', ['paper', 'apple', 'mobile']);
    expect((await forms([tpl])).forms).not.toContain('page');
    await setting(`org:${kit.org.id}`, 'channels.blocked', []);
  });

  it('leaves Card and Paper off for a template without a print design', async () => {
    const tpl = await fixture.kit.scanTemplate('Plain', CHECK_IN as never);
    await paperOn(tpl);
    const got = await forms([tpl]);
    expect(got.forms).not.toContain('paper');
    expect(got.forms).not.toContain('card');
    expect(got.printDesign).toBe(false);
  });

  it('names no form when no template is accepted', async () => {
    expect(await forms([])).toEqual({ forms: [], printDesign: false, pickup: false });
  });
});

const REQ = {
  pieces: ['door_guide'],
  stations: { door: 1 },
  cards: {},
  setup: {
    roles: ['scanner'],
    preset: 'gym',
    modulesOn: [],
    modulesOff: [],
    houseRules: [],
    contacts: [],
    replacedRows: {},
    requirePractice: 'off',
  },
  paper: 'letter',
  cardStock: 'badge_insert',
  cover: 'panel',
  size: 'standard',
  motif: 'none',
} as unknown as KitPrintRequest;

describe('door guide accepted set', () => {
  it("prints an event door's forms and signals from the event's own templates only", async () => {
    const { kit } = fixture;
    const store = await kit.scanTemplate('Event store', CHECK_IN as never, {
      passStyle: { storeCard: { primaryFields: [] } },
    });
    await kit.scanTemplate('Other guest', {
      ...CHECK_IN,
      access: {
        input: { plan: 'tier', until: 'endsAt' },
        plans: [{ id: 'guest', label: 'Guest', kind: 'guest', zones: [{ zone: '*' }] }],
      },
    } as never);
    const event = await kit.event({ templateIds: [store] });
    const session = await fixture.parent('Event door');
    await run(kit.env.DB, 'UPDATE scanning_sessions SET accepts = ? WHERE id = ?', [
      admitsJson({ templateIds: [], eventIds: [event.id] }),
      session.id,
    ]);
    const row = await loadScanningSession(kit.ctx, session.id, 'live');
    const door = await loadDoorInput(kit.ctx, row, {
      ...REQ,
      setup: { ...REQ.setup, preset: 'custom' },
    });
    expect(door.forms).toEqual((await forms([store])).forms);
    expect(door.forms).not.toContain('paper');
    expect(door.modules).toContain('counter');
    expect(door.modules).not.toContain('visitors');
  });
});

describe('door guide edition', () => {
  it('is the same for the same door printed on two different days', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Edition days');
    const row = await loadScanningSession(kit.ctx, session.id, 'live');
    const first = await loadDoorInput(kit.ctx, row, REQ);
    kit.clock.advance(3 * 86_400_000 + 5 * 3_600_000);
    const later = await loadDoorInput(kit.ctx, row, REQ);
    expect(later.meta.printed).not.toBe(first.meta.printed);
    expect(later.meta.edition).toBe(first.meta.edition);
  });
});
