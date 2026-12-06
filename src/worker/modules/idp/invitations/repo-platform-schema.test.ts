// The provisioning rebuild: the CHECKs and triggers of the rebuilt platform_invitations, at the database. The older guards (groups,
// history, personal fixed) stay covered in ../schema.test.ts; this file covers what 0443 adds and recreates.
import { describe, expect, it } from 'vitest';
import { makeApiKey, makeOrg } from '../../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../../test/helpers/triggers.ts';
import { first, type SqlValue } from '../../../platform/db.ts';
import {
  claim,
  clearMarks,
  group,
  insert,
  marked,
  orgInvitation,
  person,
  refused,
  update,
  world,
} from '../access-test-fixtures.ts';
import { platformById } from './repo-platform.ts';
import { platformOrg } from './repo-platform-row.ts';

const f = await world();
const now = f.clock.now();
const EMAIL = 'new@example.test';
const p = await person(f);
const slug = () => `s-${f.ids.id()}`;
const spec = (s = slug(), extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name: 'Rain City Fit', slug: s, preset: 'standard', ...extra });

function make(over: Record<string, SqlValue> = {}, verb = 'INSERT') {
  const id = (over.id as string | undefined) ?? f.ids.id();
  return {
    id,
    result: insert(
      'platform_invitations',
      {
        id,
        email: EMAIL,
        token_hash: f.ids.token(),
        groups: '[]',
        developer: 0,
        created_by_user: p.id,
        created_at: now,
        expires_at: now + 10,
        claim_until: now + 10,
        ...over,
      },
      verb,
    ),
  };
}
const made = async (over: Record<string, SqlValue> = {}) => {
  const m = make(over);
  expect(await m.result).toBeNull();
  return m.id;
};
const accept = (id: string, orgId: string | null, subject = p.subject) =>
  update(
    'platform_invitations',
    'accepted_at = ?, accepted_subject = ?, accepted_org_id = ?',
    'id = ?',
    [now, subject, orgId, id],
  );

describe('platform_invitations CHECKs (provisioning rebuild)', () => {
  it('takes support with developer, an org alone, refuses support alone, and still refuses nothing to grant', async () => {
    const org = await makeOrg(f);
    expect(await make({ support: 1, developer: 1 }).result).toBeNull();
    expect(await make({ support: 1 }).result).toMatch(/CHECK/);
    expect(await make({ new_org: spec() }).result).toBeNull();
    expect(
      await make({ org_invitation_id: await orgInvitation(f, org.id, EMAIL) }).result,
    ).toBeNull();
    expect(await make().result).toMatch(/CHECK/);
  });

  it('refuses an existing and a new org together', async () => {
    const org = await makeOrg(f);
    const inv = await orgInvitation(f, org.id, EMAIL);
    expect(await make({ org_invitation_id: inv, new_org: spec() }).result).toMatch(/CHECK/);
  });

  it('lets personal stand alone, but not carry support alone', async () => {
    await group(f, 'g_0443');
    expect(await make({ personal: 1, new_org: spec() }).result).toBeNull();
    expect(await make({ personal: 1 }).result).toBeNull();
    expect(await make({ personal: 1, groups: '["g_0443"]' }).result).toBeNull();
    expect(await make({ personal: 1, support: 1 }).result).toMatch(/CHECK/);
    expect(await make({ personal: 2, developer: 1 }).result).toMatch(/CHECK/);
    expect(await make({ support: 2 }).result).toMatch(/CHECK/);
  });

  it('refuses support or an org from a Platform key, keeps its group invitations', async () => {
    await group(f, 'g_0443_key');
    const key = await makeApiKey(f);
    const byKey = { created_by_user: null, created_by_key: key.id };
    expect(await make({ ...byKey, groups: '["g_0443_key"]' }).result).toBeNull();
    expect(await make({ ...byKey, support: 1 }).result).toMatch(/CHECK/);
    expect(await make({ ...byKey, new_org: spec() }).result).toMatch(/CHECK/);
  });

  it('takes a trimmed name of 1 to 100 characters', async () => {
    expect(await make({ support: 1, developer: 1, name: 'Ada' }).result).toBeNull();
    expect(await make({ support: 1, developer: 1, name: '' }).result).toMatch(/CHECK/);
    expect(await make({ support: 1, developer: 1, name: ' Ada' }).result).toMatch(/CHECK/);
    expect(await make({ support: 1, developer: 1, name: 'x'.repeat(101) }).result).toMatch(/CHECK/);
  });

  it('holds a new org spec to name, slug and preset', async () => {
    const bad = [
      spec(slug(), { name: '' }),
      spec(slug(), { name: 'x'.repeat(121) }),
      spec('a'),
      spec('-abc'),
      spec('Abc'),
      spec('a_b'),
      spec(slug(), { preset: 'developer' }),
      spec(`personal-${f.ids.id()}`),
    ];
    for (const s of bad) expect(await make({ new_org: s }).result, s).toMatch(/CHECK/);
    // Not three keys or not an object: the insert trigger, before the CHECK, refuses these.
    for (const s of ['[]', 'not json', spec(slug(), { preset: 7 }), JSON.stringify({ name: 'N' })])
      expect(await make({ new_org: s }).result, s).toMatch(
        /CHECK|JSON|invalid platform invitation org/,
      );
  });

  it('sets accepted_org_id exactly when an invitation with an org is accepted', async () => {
    const org = await makeOrg(f);
    const plain = await made({ developer: 1 });
    expect(await accept(plain, org.id)).toMatch(/CHECK|invalid platform invitation org/);
    expect(await accept(plain, null)).toBeNull();
    const withOrg = await made({ org_invitation_id: await orgInvitation(f, org.id, EMAIL) });
    expect(await accept(withOrg, null)).toMatch(/CHECK/);
    expect(
      await update('platform_invitations', 'accepted_org_id = ?', 'id = ?', [org.id, withOrg]),
    ).toMatch(/CHECK/);
    expect(await accept(withOrg, org.id)).toBeNull();
  });
});

describe('0443 platform_invitations_org_valid', () => {
  it('needs the paired org invitation open, to the same address, in an org that is not personal', async () => {
    const org = await makeOrg(f);
    expect(
      await make({ org_invitation_id: await orgInvitation(f, org.id, 'other@example.test') })
        .result,
    ).toMatch(/invalid platform invitation org/);
    const closed = await orgInvitation(f, org.id, EMAIL);
    await update('org_invitations', 'revoked_at = ?', 'id = ?', [now, closed]);
    expect(await make({ org_invitation_id: closed }).result).toMatch(
      /invalid platform invitation org/,
    );
    // 0161 already refuses that org invitation; past it, this trigger refuses the platform invitation too.
    const mine = await makeOrg(f, { personalUserId: (await person(f)).id });
    const intoPersonal = await withoutTrigger(f.env.DB, 'org_invitations_personal_single', () =>
      orgInvitation(f, mine.id, EMAIL),
    );
    expect(await make({ org_invitation_id: intoPersonal }).result).toMatch(
      /invalid platform invitation org/,
    );
    expect(await make({ org_invitation_id: f.ids.id() }).result).toMatch(
      /invalid platform invitation org|FOREIGN KEY/,
    );
  });

  it('needs a new org spec of exactly three keys and a known preset', async () => {
    expect(await make({ new_org: spec(slug(), { extra: 'x' }) }).result).toMatch(
      /invalid platform invitation org/,
    );
    expect(await make({ new_org: spec(slug(), { preset: 'nope' }) }).result).toMatch(
      /invalid platform invitation org/,
    );
  });
});

describe('0443 platform_invitations_immutable and _accepted_org', () => {
  it('fixes name, support and the org at creation, and the accepted org once accepted', async () => {
    const org = await makeOrg(f);
    const s = slug();
    const id = await made({ name: 'Ada', support: 1, new_org: spec(s) });
    for (const [set, params] of [
      ['name = ?', ['Bo']],
      ['support = 0', []],
      ['new_org = ?', [spec()]],
      ['org_invitation_id = ?', [await orgInvitation(f, org.id, EMAIL)]],
    ] as const)
      expect(await update('platform_invitations', set, 'id = ?', [...params, id]), set).toMatch(
        /immutable/,
      );
    const made1 = await makeOrg(f, { slug: s });
    expect(await accept(id, made1.id)).toBeNull();
    const other = await makeOrg(f, { slug: `${s}-3` });
    expect(
      await update('platform_invitations', 'accepted_org_id = ?', 'id = ?', [other.id, id]),
    ).toMatch(/immutable/);
  });

  it('takes the paired org, or the org made under the slug or slug-N, nothing else', async () => {
    const s = slug();
    const id = await made({ new_org: spec(s) });
    for (const wrong of [`${s}-x`, `${s}-0`, `${s}x`, `${s}-2a`]) {
      const o = await makeOrg(f, { slug: wrong });
      expect(await accept(id, o.id), wrong).toMatch(/invalid platform invitation org/);
    }
    expect(await accept(id, (await makeOrg(f, { slug: `${s}-12` })).id)).toBeNull();

    const paired = await makeOrg(f);
    const elsewhere = await makeOrg(f);
    const existing = await made({ org_invitation_id: await orgInvitation(f, paired.id, EMAIL) });
    expect(await accept(existing, elsewhere.id)).toMatch(/invalid platform invitation org/);
    expect(await accept(existing, paired.id)).toBeNull();
  });

  it('refuses an org under the slug that this accept did not make', async () => {
    const s = slug();
    const id = await made({ new_org: spec(s) });
    const older = f.ids.id();
    const org = { id: older, slug: s, name: 'Older', status: 'active', branding: '{}' };
    expect(await insert('orgs', { ...org, created_at: now - 1, updated_at: now - 1 })).toBeNull();
    expect(await accept(id, older)).toMatch(/invalid platform invitation org/);
    const staffed = await makeOrg(f, { slug: `${s}-2` });
    const joined = await insert('org_memberships', {
      id: f.ids.id(),
      org_id: staffed.id,
      user_id: (await person(f)).id,
      invitation_id: await orgInvitation(f, staffed.id, 'staff@example.test'),
      joined_at: now,
      roles: '["org_admin"]',
      created_at: now,
    });
    expect(joined).toBeNull();
    expect(await accept(id, staffed.id)).toMatch(/invalid platform invitation org/);
  });

  it('refuses a personal org made under the slug', async () => {
    const s = slug();
    const id = await made({ new_org: spec(s) });
    const owner = await person(f);
    const personal = await makeOrg(f, { slug: s, personalUserId: owner.id });
    expect(await accept(id, personal.id)).toMatch(/invalid platform invitation org/);
  });
});

describe('0443 recreated guards', () => {
  it('still refuses a delete and a replace of id or token', async () => {
    const id = await made({ support: 1, developer: 1 });
    expect(await refused('DELETE FROM platform_invitations WHERE id = ?', [id])).toMatch(
      /immutable/,
    );
    expect(await make({ id, support: 1, developer: 1 }, 'INSERT OR REPLACE').result).toMatch(
      /UNIQUE/,
    );
    const row = await first<{ token_hash: string }>(
      f.env.DB,
      'SELECT token_hash FROM platform_invitations WHERE id = ?',
      [id],
    );
    expect(
      await make(
        { token_hash: row?.token_hash ?? '', support: 1, developer: 1 },
        'INSERT OR REPLACE',
      ).result,
    ).toMatch(/UNIQUE/);
  });

  it('pairs an org invitation with one platform invitation, replace included', async () => {
    const org = await makeOrg(f);
    const inv = await orgInvitation(f, org.id, EMAIL);
    await made({ org_invitation_id: inv });
    expect(await make({ org_invitation_id: inv }).result).toMatch(/UNIQUE/);
    expect(await make({ org_invitation_id: inv }, 'INSERT OR REPLACE').result).toMatch(/UNIQUE/);
  });

  it('holds a new-org slug for one pending invitation; an ended one frees it', async () => {
    const s = slug();
    const first1 = await made({ new_org: spec(s) });
    expect(await make({ new_org: spec(s) }).result).toMatch(/UNIQUE/);
    expect(await make({ new_org: spec(s) }, 'INSERT OR REPLACE').result).toMatch(/UNIQUE/);
    expect(
      await update('platform_invitations', 'revoked_at = ?', 'id = ?', [now, first1]),
    ).toBeNull();
    expect(await make({ new_org: spec(s) }).result).toBeNull();
  });

  it('marks the claimers and the accepted subject dirty when it ends', async () => {
    const claimer = await person(f);
    const id = await made({ support: 1, developer: 1 });
    await claim(f, { platform: id }, claimer.subject, now + 5);
    await clearMarks([claimer.subject, p.subject]);
    expect(await accept(id, null)).toBeNull();
    expect(await marked([claimer.subject, p.subject])).toEqual([claimer.subject, p.subject].sort());
  });
});

describe('0443 rows through the repo', () => {
  it('reads name, support and the org back', async () => {
    const org = await makeOrg(f, { name: 'Acme' });
    const inv = await orgInvitation(f, org.id, EMAIL, ['pass_operator', 'template_author']);
    const existing = await made({ name: 'Ada', support: 1, org_invitation_id: inv });
    const row = await platformById(f.env.DB, existing, now);
    expect(row && { name: row.name, support: row.support, org: platformOrg(row) }).toEqual({
      name: 'Ada',
      support: 1,
      org: {
        mode: 'existing',
        id: org.id,
        name: 'Acme',
        roles: ['pass_operator', 'template_author'],
        staff: false,
      },
    });

    const s = slug();
    const fresh = await made({ new_org: spec(s) });
    const before = await platformById(f.env.DB, fresh, now);
    expect(before && platformOrg(before)).toEqual({
      mode: 'new',
      id: null,
      name: 'Rain City Fit',
      roles: ['org_admin'],
      staff: false,
    });
    const madeOrg = await makeOrg(f, { slug: s, name: 'Rain City Fit Co' });
    expect(await accept(fresh, madeOrg.id)).toBeNull();
    const after = await platformById(f.env.DB, fresh, now);
    expect(after && platformOrg(after)).toMatchObject({ id: madeOrg.id, name: 'Rain City Fit Co' });
  });
});
