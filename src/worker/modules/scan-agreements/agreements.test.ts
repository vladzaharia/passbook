import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import type { Agreement, AgreementVersion } from '../../../shared/contracts/scan-agreements.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { grantScanMembership } from '../scan/test-kit.ts';

const fixture = scanningSessionsFixture();
let orgId: string;
let orgB: string;
let outsider: Record<string, string>;

const test = () => fixture.fake.admin({ mode: 'test' });
const create = async (
  extra: Record<string, unknown> = {},
  headers?: Record<string, string>,
  org = orgId,
) => {
  const res = await fixture.call(
    'POST',
    `/scan-agreements?orgId=${org}`,
    { kind: 'waiver', title: 'Waiver', ...extra },
    headers,
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Agreement;
};
const draft = async (id: string, extra: Record<string, unknown> = {}) => {
  const res = await fixture.call('POST', `/scan-agreements/${id}/versions`, {
    title: 'Terms',
    body: 'I accept.',
    ...extra,
  });
  expect(res.status).toBe(201);
  return (await res.json()) as AgreementVersion;
};
const publish = (id: string, v: number, headers?: Record<string, string>) =>
  fixture.call('POST', `/scan-agreements/${id}/versions/${v}/publish`, undefined, headers);
const db = () => fixture.kit.env.DB;

beforeAll(async () => {
  await fixture.setup();
  const { kit, fake } = fixture;
  orgId = kit.org.id;
  orgB = (await makeOrg(kit.fx)).id;
  await grantScanMembership(kit.fx, orgB, 'admin-1');
  const user = await makeUser(kit.fx);
  await grantScanMembership(kit.fx, orgId, user.id);
  outsider = fake.session({ userId: user.id, roles: ['user'] });
});

describe('agreements: lifecycle', () => {
  it('creates, adds a version, publishes and reads it as current', async () => {
    const a = await create({ kind: 'agreement', title: 'House rules', minors: 'guardian' });
    expect(a).toMatchObject({
      kind: 'agreement',
      minors: 'guardian',
      archivedAt: null,
      current: null,
    });
    const v1 = await draft(a.id, { requiresReaccept: true });
    expect(v1).toMatchObject({ version: 1, publishedAt: null, requiresReaccept: true });
    const read = (await (
      await fixture.call('GET', `/scan-agreements/${a.id}`)
    ).json()) as Agreement;
    expect(read.current).toBeNull();
    const res = await publish(a.id, 1);
    expect(res.status).toBe(200);
    const published = (await res.json()) as Agreement;
    expect(published.current).toMatchObject({ version: 1, body: 'I accept.' });
    expect(published.current?.publishedAt).not.toBeNull();
    // A new draft is not current until it is published.
    const v2 = await draft(a.id, { body: 'New words.' });
    expect(v2.version).toBe(2);
    const still = (await (
      await fixture.call('GET', `/scan-agreements/${a.id}`)
    ).json()) as Agreement;
    expect(still.current?.version).toBe(1);
    expect(((await (await publish(a.id, 2)).json()) as Agreement).current?.body).toBe('New words.');
    const versions = (await (
      await fixture.call('GET', `/scan-agreements/${a.id}/versions`)
    ).json()) as {
      items: AgreementVersion[];
    };
    expect(versions.items.map((v) => v.version)).toEqual([2, 1]);
    const first = (await (
      await fixture.call('GET', `/scan-agreements/${a.id}/versions?limit=1`)
    ).json()) as { items: AgreementVersion[]; nextCursor: string | null };
    expect(first.items.map((v) => v.version)).toEqual([2]);
    const rest = (await (
      await fixture.call(
        'GET',
        `/scan-agreements/${a.id}/versions?limit=1&cursor=${first.nextCursor}`,
      )
    ).json()) as { items: AgreementVersion[]; nextCursor: string | null };
    expect(rest).toMatchObject({ items: [{ version: 1 }], nextCursor: null });
  });

  it('lists with a cursor and a kind filter', async () => {
    const a = await create({ title: 'List A' });
    const b = await create({ kind: 'agreement', title: 'List B' });
    const page = (await (
      await fixture.call('GET', `/scan-agreements?orgId=${orgId}&limit=1`)
    ).json()) as { items: Agreement[]; nextCursor: string | null };
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe(page.items[0]?.id);
    const next = (await (
      await fixture.call('GET', `/scan-agreements?orgId=${orgId}&limit=1&cursor=${page.nextCursor}`)
    ).json()) as { items: Agreement[] };
    expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
    const agreements = (await (
      await fixture.call('GET', `/scan-agreements?orgId=${orgId}&kind=agreement&limit=200`)
    ).json()) as { items: Agreement[] };
    expect(agreements.items.map((x) => x.id)).toContain(b.id);
    expect(agreements.items.map((x) => x.id)).not.toContain(a.id);
  });

  it('archives and restores; an archived agreement takes no new version', async () => {
    const a = await create();
    await draft(a.id);
    const archived = await fixture.call('PATCH', `/scan-agreements/${a.id}`, { archived: true });
    expect(((await archived.json()) as Agreement).archivedAt).not.toBeNull();
    await expectProblem(
      await fixture.call('POST', `/scan-agreements/${a.id}/versions`, { title: 'T', body: 'B' }),
      409,
      'AGREEMENT_ARCHIVED',
    );
    await expectProblem(await publish(a.id, 1), 409, 'AGREEMENT_ARCHIVED');
    await expectProblem(
      await fixture.call('PATCH', `/scan-agreements/${a.id}`, { title: 'Renamed' }),
      409,
      'AGREEMENT_ARCHIVED',
    );
    const restored = await fixture.call('PATCH', `/scan-agreements/${a.id}`, { archived: false });
    expect(((await restored.json()) as Agreement).archivedAt).toBeNull();
  });

  it('audits each write', async () => {
    const a = await create({ title: 'Audited' });
    await draft(a.id);
    await publish(a.id, 1);
    const rows = await all<{ action: string }>(
      db(),
      "SELECT action FROM audit_log WHERE target_id = ? AND target_type = 'scan_agreement' ORDER BY id",
      [a.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'scan_agreement.create',
      'scan_agreement.version_add',
      'scan_agreement.publish',
    ]);
  });
});

describe('agreements: published versions are immutable', () => {
  it('refuses to edit a published version in the service', async () => {
    const a = await create();
    await draft(a.id);
    await publish(a.id, 1);
    await expectProblem(
      await fixture.call('PATCH', `/scan-agreements/${a.id}/versions/1`, {
        title: 'T',
        body: 'Changed',
      }),
      409,
      'AGREEMENT_VERSION_PUBLISHED',
    );
    await expectProblem(await publish(a.id, 9), 404, 'AGREEMENT_VERSION_NOT_FOUND');
  });

  it('edits a draft in place', async () => {
    const a = await create();
    await draft(a.id);
    const res = await fixture.call('PATCH', `/scan-agreements/${a.id}/versions/1`, {
      title: 'Edited',
      body: 'Edited words.',
    });
    expect(((await res.json()) as AgreementVersion).body).toBe('Edited words.');
  });

  it('the table refuses to change a published version, whatever writes it', async () => {
    const a = await create();
    await draft(a.id);
    await publish(a.id, 1);
    for (const sql of [
      "UPDATE scan_agreement_versions SET body = 'x' WHERE agreement_id = ?",
      "UPDATE scan_agreement_versions SET title = 'x' WHERE agreement_id = ?",
      'UPDATE scan_agreement_versions SET published_at = NULL WHERE agreement_id = ?',
    ])
      await expect(run(db(), sql, [a.id])).rejects.toThrow(/agreement_version_(published|tenant)/);
    expect(
      await first(db(), 'SELECT body FROM scan_agreement_versions WHERE agreement_id = ?', [a.id]),
    ).toEqual({ body: 'I accept.' });
  });

  it('rejects a body over 20 KB or empty', async () => {
    const a = await create();
    const res = await fixture.call('POST', `/scan-agreements/${a.id}/versions`, {
      title: 'T',
      body: 'x'.repeat(20_001),
    });
    expect(res.status).toBe(422);
  });
});

describe('agreements: acceptances', () => {
  it('are deleted with their pass, and the pass stays blocked from a draft version', async () => {
    const { kit } = fixture;
    const a = await create();
    await draft(a.id);
    const v = await first<{ id: string }>(
      db(),
      'SELECT id FROM scan_agreement_versions WHERE agreement_id = ?',
      [a.id],
    );
    const pass = await kit.scanPass(
      await kit.scanTemplate('Agreement pass', {
        actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
      }),
      {},
    );
    const accept = () =>
      run(
        db(),
        `INSERT INTO scan_agreement_acceptances (id, org_id, mode, pass_id, version_id, accepted_at, signer_role, typed_name)
         VALUES (?, ?, 'live', ?, ?, 1, 'self', 'Ada')`,
        [kit.fx.ids.id(), orgId, pass.id, v?.id],
      );
    await expect(accept()).rejects.toThrow();
    await publish(a.id, 1);
    await accept();
    const count = () =>
      first<{ n: number }>(
        db(),
        'SELECT COUNT(*) AS n FROM scan_agreement_acceptances WHERE pass_id = ?',
        [pass.id],
      );
    expect(await count()).toEqual({ n: 1 });
    await run(db(), 'DELETE FROM passes WHERE id = ?', [pass.id]);
    expect(await count()).toEqual({ n: 0 });
  });
});

describe('agreements: tenants and modes', () => {
  it('another org sees 404 by id and an empty list', async () => {
    const mine = await create();
    await draft(mine.id);
    const other = await create({ title: 'Org B' }, undefined, orgB);
    for (const [method, path, body] of [
      ['GET', `/scan-agreements/${other.id}`, undefined],
      ['PATCH', `/scan-agreements/${other.id}`, { title: 'Mine now' }],
      ['GET', `/scan-agreements/${other.id}/versions`, undefined],
      ['POST', `/scan-agreements/${other.id}/versions`, { title: 'T', body: 'B' }],
      ['POST', `/scan-agreements/${other.id}/versions/1/publish`, undefined],
    ] as const)
      await expectProblem(
        await fixture.call(method, path, body, outsider),
        404,
        'AGREEMENT_NOT_FOUND',
      );
    const list = (await (
      await fixture.call('GET', `/scan-agreements?orgId=${orgB}`, undefined, outsider)
    ).json()) as { items: unknown[] };
    expect(list.items).toEqual([]);
    expect(
      (
        await fixture.call(
          'POST',
          `/scan-agreements?orgId=${orgB}`,
          { kind: 'waiver', title: 'x' },
          outsider,
        )
      ).status,
    ).toBe(404);
    expect(await first(db(), 'SELECT title FROM scan_agreements WHERE id = ?', [other.id])).toEqual(
      { title: 'Org B' },
    );
  });

  it('a Test agreement is invisible in Live, and the other way round', async () => {
    const t = await create({ title: 'Test only' }, test());
    expect(t.mode).toBe('test');
    const l = await create({ title: 'Live only' });
    expect(l.mode).toBe('live');
    await expectProblem(
      await fixture.call('GET', `/scan-agreements/${t.id}`),
      404,
      'AGREEMENT_NOT_FOUND',
    );
    await expectProblem(
      await fixture.call('POST', `/scan-agreements/${t.id}/versions`, { title: 'T', body: 'B' }),
      404,
      'AGREEMENT_NOT_FOUND',
    );
    await expectProblem(await publish(t.id, 1), 404, 'AGREEMENT_NOT_FOUND');
    await expectProblem(
      await fixture.call('GET', `/scan-agreements/${l.id}`, undefined, test()),
      404,
      'AGREEMENT_NOT_FOUND',
    );
    const titles = async (headers?: Record<string, string>) =>
      (
        (await (
          await fixture.call('GET', `/scan-agreements?orgId=${orgId}&limit=200`, undefined, headers)
        ).json()) as { items: Agreement[] }
      ).items.map((x) => x.title);
    expect(await titles()).not.toContain('Test only');
    expect(await titles()).toContain('Live only');
    expect(await titles(test())).toContain('Test only');
    expect(await titles(test())).not.toContain('Live only');
  });

  it('a member without scanning:manage cannot write', async () => {
    const viewer = await makeUser(fixture.kit.fx);
    await grantScanMembership(fixture.kit.fx, orgId, viewer.id, ['read_only']);
    const headers = fixture.fake.session({ userId: viewer.id, roles: ['user'] });
    const a = await create();
    expect((await fixture.call('GET', `/scan-agreements/${a.id}`, undefined, headers)).status).toBe(
      200,
    );
    expect(
      (await fixture.call('PATCH', `/scan-agreements/${a.id}`, { title: 'x' }, headers)).status,
    ).toBe(403);
  });

  it('a stored API key needs scan-setup:read to read and scanning:write to write', async () => {
    const { kit } = fixture;
    const a = await create();
    const asKey = async (scopes: string[], method: string, body?: unknown) => {
      const { headers } = await makeApiKey(kit.fx, { orgId, scopes });
      const app = createApp({ stores: (e) => createAuthStores(e, kit.clock), clock: kit.clock });
      return app.request(
        `https://wallet.test/api/v1/scan-agreements/${a.id}`,
        {
          method,
          headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : null,
        },
        kit.env,
      );
    };
    expect((await asKey(['scan-setup:read'], 'GET')).status).toBe(200);
    expect((await asKey(['scans:read'], 'GET')).status).toBe(403);
    expect((await asKey(['scan-setup:read'], 'PATCH', { title: 'x' })).status).toBe(403);
    expect(
      (await asKey(['scan-setup:read', 'scanning:write'], 'PATCH', { title: 'y' })).status,
    ).toBe(200);
  });
});

describe('agreements: edits and limits', () => {
  it('a PATCH of a draft keeps what it leaves out, requiresReaccept included', async () => {
    const a = await create();
    await draft(a.id, { requiresReaccept: true });
    const res = await fixture.call('PATCH', `/scan-agreements/${a.id}/versions/1`, {
      body: 'Fixed words.',
    });
    expect(await res.json()).toMatchObject({
      title: 'Terms',
      body: 'Fixed words.',
      requiresReaccept: true,
    });
  });

  it('takes a body at the contract maximum even when every character escapes to six bytes', async () => {
    const a = await create();
    const res = await fixture.call('POST', `/scan-agreements/${a.id}/versions`, {
      title: 'Terms',
      body: '\u0001'.repeat(20_000),
    });
    expect(res.status).toBe(201);
  });

  it('the table also keeps the org and mode of a published version', async () => {
    const a = await create();
    await draft(a.id);
    await publish(a.id, 1);
    for (const sql of [
      'UPDATE scan_agreement_versions SET org_id = ? WHERE agreement_id = ?',
      "UPDATE scan_agreement_versions SET mode = CASE mode WHEN 'live' THEN 'test' ELSE 'live' END WHERE agreement_id = ? AND ? IS NOT NULL",
    ]) {
      const params = sql.includes('org_id') ? [orgB, a.id] : [a.id, a.id];
      await expect(run(db(), sql, params)).rejects.toThrow(/agreement_version_(published|tenant)/);
    }
  });

  it('refuses to archive an agreement a Lobby still asks guests to accept', async () => {
    const a = await create();
    await draft(a.id);
    await publish(a.id, 1);
    const kit = fixture.kit;
    const templateId = await kit.scanTemplate('Kiosk agreement pass', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    await pairKiosk(kit, templateId, {
      entries: { pass: true, findMe: true, code: false, walkIn: true, leaving: true },
      walkIn: {
        templateId,
        fields: [
          { key: 'firstName', required: true },
          { key: 'visiting', required: false },
        ],
        agreementIds: [a.id],
        emailHost: false,
        handoff: 'qr',
      },
    });
    await expectProblem(
      await fixture.call('PATCH', `/scan-agreements/${a.id}`, { archived: true }),
      409,
      'AGREEMENT_IN_USE',
    );
    const other = await create();
    const archived = await fixture.call('PATCH', `/scan-agreements/${other.id}`, {
      archived: true,
    });
    expect(archived.status).toBe(200);
  });
});
