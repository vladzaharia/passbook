import { describe, expect, it, vi } from 'vitest';
import { makeOrg, makeSession, makeUser, persistTemplate } from '../../../../test/helpers/index.ts';
import { ALTERNATE, SIGNATURE } from '../../../passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { run } from '../../platform/db.ts';
import { pdfKit } from '../prints/pdf-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';

const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));
const EXAMPLE = 'starter-event-ticket';
registry.push(
  { ...SIGNATURE, fits: { ...SIGNATURE.fits, blueprints: [EXAMPLE] } } as PrintDesign,
  ALTERNATE,
);

const base = (orgId: string) => `/orgs/${orgId}/print-designs`;
const json = { 'content-type': 'application/json' };
const ORIGIN = 'https://wallet.test';

type Kit = Awaited<ReturnType<typeof pdfKit>>['kit'];

/** A member of `orgId` with only the given roles, signed in. */
async function member(kit: Kit, orgId: string, role: string) {
  const user = await makeUser(kit.fx);
  const invitation = kit.fx.ids.id();
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      invitation,
      orgId,
      user.primaryEmail,
      `["${role}"]`,
      kit.fx.ids.token(),
      now,
      now + 3600_000,
      now,
    ],
  );
  await run(
    kit.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [kit.fx.ids.id(), orgId, user.id, invitation, `["${role}"]`, now],
  );
  const session = await makeSession(kit.fx, { userId: user.id });
  return { ...session.headers, origin: ORIGIN };
}

const status = (kit: Kit, path: string, headers?: Record<string, string>, post = false) =>
  kit
    .api(path, {
      ...(headers ? { headers: { ...headers, ...json } } : {}),
      ...(post
        ? { method: 'POST', body: JSON.stringify({ design: SIGNATURE.id, size: 'cr80' }) }
        : {}),
    })
    .then((r) => r.status);

describe('print design access', () => {
  it('opens the catalogue to template rights, and a preview to authors and printers', async () => {
    const { kit } = await pdfKit();
    const org = kit.org.id;
    const list = `${base(org)}?kind=admission&size=cr80`;
    const one = `${base(org)}/${SIGNATURE.id}`;
    const preview = `${base(org)}/preview`;
    const author = await member(kit, org, 'template_author');
    expect(await status(kit, list, author)).toBe(200);
    expect(await status(kit, one, author)).toBe(200);
    expect(await status(kit, preview, author, true)).toBe(200);
    const printer = await member(kit, org, 'read_only');
    expect(await status(kit, list, printer)).toBe(200);
    expect(await status(kit, preview, printer, true)).toBe(403);

    const key = (scopes: string[], orgId = org) =>
      kit.auth.apiKey({ orgId, scopes: scopes as never });
    const matrix: [string[], number, number][] = [
      [['templates:read'], 200, 403],
      [['templates:write'], 200, 200],
      [['passes:write'], 200, 200],
      [['passes:read'], 403, 403],
    ];
    for (const [scopes, read, write] of matrix) {
      const headers = await key(scopes);
      expect(await status(kit, list, headers)).toBe(read);
      expect(await status(kit, one, headers)).toBe(read);
      expect(await status(kit, preview, headers, true)).toBe(write);
    }
    const otherOrg = (await makeOrg(kit.fx)).id;
    const foreign = await key(['templates:write', 'passes:write'], otherOrg);
    for (const [path, post] of [
      [list, false],
      [one, false],
      [preview, true],
    ] as const) {
      expect(await status(kit, path, foreign, post)).toBe(403);
      expect(await status(kit, path, await member(kit, otherOrg, 'template_author'), post)).toBe(
        403,
      );
      expect(await status(kit, path, kit.auth.user(), post)).toBe(403);
      expect(await status(kit, path, undefined, post)).toBe(401);
      const holder = await makeSession(kit.fx, { userId: 'admin-1', amr: 'magic_link' });
      expect(await status(kit, path, { ...holder.headers, origin: ORIGIN }, post)).toBe(403);
    }
  });

  it('keeps the calibration card for those who print', async () => {
    const { kit } = await pdfKit();
    const url = `${base(kit.org.id)}/calibration.pdf?size=cr80`;
    expect(await status(kit, url, await member(kit, kit.org.id, 'template_author'))).toBe(403);
    const key = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['templates:write'] });
    expect(await status(kit, url, key)).toBe(403);
    const printer = await kit.auth.apiKey({ orgId: kit.org.id, scopes: ['passes:write'] });
    expect(await status(kit, url, printer)).toBe(200);
  });

  it('refuses a preview while printing is off, and too many options', async () => {
    const { kit } = await pdfKit();
    const send = (body: unknown) =>
      kit.api(`${base(kit.org.id)}/preview`, {
        method: 'POST',
        headers: { ...kit.auth.admin(), ...json },
        body: JSON.stringify(body),
      });
    const options = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`o${i}`, 'a']));
    expect((await send({ design: SIGNATURE.id, size: 'cr80', options })).status).toBe(422);
    await run(
      kit.env.DB,
      "UPDATE settings SET value = 'false' WHERE scope = 'platform' AND key = 'print.enabled'",
    );
    clearSettingsCache(kit.env.DB);
    const res = await send({ design: SIGNATURE.id, size: 'cr80' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('PRINTING_OFF');
  });

  it('answers PRINT_SLOT_LOCKED for an edit to the code or the typed form', async () => {
    const { kit } = await pdfKit();
    for (const id of ['code', 'typed']) {
      const res = await kit.api(`${base(kit.org.id)}/preview`, {
        method: 'POST',
        headers: { ...kit.auth.admin(), ...json },
        body: JSON.stringify({
          design: SIGNATURE.id,
          size: 'cr80',
          edits: { [id]: { hide: true } },
        }),
      });
      expect(res.status).toBe(422);
      expect(((await res.json()) as { code: string }).code).toBe('PRINT_SLOT_LOCKED');
    }
  });
});

describe('print design list', () => {
  it('takes the blueprint slug as written, starter- included', async () => {
    const { kit } = await pdfKit();
    const res = await kit.api(`${base(kit.org.id)}?kind=admission&size=cr80&blueprint=${EXAMPLE}`, {
      headers: kit.auth.admin(),
    });
    const body = (await res.json()) as { designs: { id: string; signature: boolean }[] };
    expect(body.designs[0]).toMatchObject({ id: SIGNATURE.id, signature: true });
  });

  it('reads blueprint, class and size from a template of the org', async () => {
    const { kit } = await pdfKit();
    const make = async (orgId: string, name: string, blueprint?: string) => {
      const resolved = kit.registry.add({
        id: `tpl-${name}-${kit.fx.ids.token(4)}`,
        version: 'v1',
        orgId,
        manifest: {
          ...EVENT_MANIFEST,
          paper: { schema: 1, size: 'cr80', barcode: 'qr' },
        } as unknown as TemplateManifest,
        passJson: EVENT_PASS as PassJson,
        assets: {},
      });
      await persistTemplate(kit.fx, resolved, { registry: kit.registry });
      if (blueprint)
        await run(kit.env.DB, 'UPDATE templates SET source_blueprint = ? WHERE id = ?', [
          blueprint,
          resolved.id,
        ]);
      return resolved.id;
    };
    const bp = await make(kit.org.id, 'bp');
    await run(kit.env.DB, 'UPDATE templates SET slug = ?, blueprint = 1 WHERE id = ?', [
      EXAMPLE,
      bp,
    ]);
    const mine = await make(kit.org.id, 'mine', bp);
    const foreign = await make((await makeOrg(kit.fx)).id, 'foreign');
    const ids = async (q: string) => {
      const res = await kit.api(`${base(kit.org.id)}?${q}`, { headers: kit.auth.admin() });
      return {
        status: res.status,
        ids: ((await res.json()) as { designs?: { id: string }[] }).designs?.map((d) => d.id),
      };
    };
    expect(await ids(`templateId=${mine}`)).toEqual({ status: 200, ids: [SIGNATURE.id] });
    // Explicit kind and size win over the template's.
    expect((await ids(`templateId=${mine}&kind=membership`)).ids).toEqual([]);
    expect((await ids(`templateId=${mine}&size=cr80p`)).status).toBe(200);
    expect((await ids(`templateId=${foreign}`)).status).toBe(404);
    expect((await ids('')).status).toBe(422);
  });
});

describe('print design slots', () => {
  it('says which slots an edit may change', async () => {
    const { kit } = await pdfKit();
    const res = await kit.api(`${base(kit.org.id)}/${SIGNATURE.id}?size=cr80`, {
      headers: kit.auth.admin(),
    });
    const { slots } = (await res.json()) as { slots: { type: string; editable: boolean }[] };
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots)
      expect(slot.editable).toBe(slot.type !== 'code' && slot.type !== 'typed');
  });
});
