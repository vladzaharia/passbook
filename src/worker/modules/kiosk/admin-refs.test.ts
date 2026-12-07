import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { KIOSK_PRESETS } from './presets.ts';
import { insertAgreement, insertTemplate } from './refs-test-fixtures.ts';

const fx = scanningSessionsFixture();
const preset = KIOSK_PRESETS[0];
beforeAll(async () => {
  await fx.setup();
  await run(fx.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [
    'business',
    fx.kit.org.id,
  ]);
});

const body = (templateId: string, agreementIds: string[] = []) => ({
  deviceRole: 'kiosk',
  name: `Door ${crypto.randomUUID().slice(0, 6)}`,
  kiosk: {
    ...preset?.settings,
    presetId: preset?.id,
    entries: { ...preset?.settings.entries, walkIn: true },
    walkIn: {
      templateId,
      fields: [
        { key: 'firstName', required: true },
        { key: 'email', required: true },
      ],
      agreementIds,
      emailHost: false,
      handoff: 'qr',
    },
  },
});
const session = async () => {
  const res = await fx.call('POST', '/scanning-sessions', {
    orgId: fx.kit.org.id,
    name: `S${crypto.randomUUID().slice(0, 6)}`,
    timeZone: 'UTC',
  });
  return ((await res.json()) as { id: string }).id;
};
const add = async (sid: string, b: ReturnType<typeof body>) =>
  fx.call('POST', `/scanning-sessions/${sid}/devices`, b);

describe('kiosk walk-in references', () => {
  it('takes this org’s template and agreement, refuses missing and foreign ones', async () => {
    const db = fx.kit.env.DB;
    const orgId = fx.kit.org.id;
    const other = (await makeOrg(fx.kit.fx)).id;
    const own = await insertTemplate(db, orgId);
    const foreign = await insertTemplate(db, other);
    const agreement = await insertAgreement(db, orgId, 'live', null, 'published');
    const wrongMode = await insertAgreement(db, orgId, 'test', null, 'published');
    const foreignAgreement = await insertAgreement(db, other, 'live', null, 'published');
    const draftOnly = await insertAgreement(db, orgId, 'live', null, 'draft');
    const noVersion = await insertAgreement(db, orgId, 'live');
    const s = await session();

    for (const templateId of [foreign, crypto.randomUUID()]) {
      const res = await add(s, body(templateId));
      await expectProblem(res, 422, 'KIOSK_WALK_IN_TEMPLATE');
      expect(JSON.stringify(await res.json())).toContain('walkIn.templateId');
    }
    for (const bad of [wrongMode, foreignAgreement, draftOnly, noVersion, crypto.randomUUID()]) {
      const res = await add(s, body(own, [agreement, bad]));
      await expectProblem(res, 422, 'KIOSK_AGREEMENT_MISSING');
      expect(JSON.stringify(await res.json())).toContain('walkIn.agreementIds.1');
    }
    const ok = await add(s, body(own, [agreement]));
    expect(ok.status, await ok.clone().text()).toBe(201);
    const { id } = (await ok.json()) as { id: string };

    const patch = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: { walkIn: body(foreign).kiosk.walkIn },
    });
    await expectProblem(patch, 422, 'KIOSK_WALK_IN_TEMPLATE');
  });

  it('keeps the stored walk-in template editable after it is archived, but takes no other archived one', async () => {
    const db = fx.kit.env.DB;
    const orgId = fx.kit.org.id;
    const stored = await insertTemplate(db, orgId);
    const later = await insertTemplate(db, orgId);
    const s = await session();
    const made = await add(s, body(stored));
    expect(made.status, await made.clone().text()).toBe(201);
    const { id } = (await made.json()) as { id: string };
    await run(db, "UPDATE templates SET status = 'archived' WHERE id IN (?, ?)", [stored, later]);

    const edit = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: { direction: 'in' },
    });
    expect(edit.status, await edit.clone().text()).toBe(200);
    const swap = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: { walkIn: { ...body(later).kiosk.walkIn } },
    });
    await expectProblem(swap, 422, 'KIOSK_WALK_IN_TEMPLATE');
  });

  it('keeps an archived agreement already on the kiosk editable, but takes no newly added archived one', async () => {
    const db = fx.kit.env.DB;
    const orgId = fx.kit.org.id;
    const tpl = await insertTemplate(db, orgId);
    const stored = await insertAgreement(db, orgId, 'live', null, 'published');
    const added = await insertAgreement(db, orgId, 'live', null, 'published');
    const s = await session();
    const made = await add(s, body(tpl, [stored]));
    expect(made.status, await made.clone().text()).toBe(201);
    const { id } = (await made.json()) as { id: string };
    await run(db, 'UPDATE scan_agreements SET archived_at = 5 WHERE id IN (?, ?)', [stored, added]);

    const edit = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: { direction: 'in' },
    });
    expect(edit.status, await edit.clone().text()).toBe(200);
    const more = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: { walkIn: { ...body(tpl, [stored, added]).kiosk.walkIn } },
    });
    await expectProblem(more, 422, 'KIOSK_AGREEMENT_MISSING');
    expect(JSON.stringify(await more.json())).toContain('walkIn.agreementIds.1');
  });
});
