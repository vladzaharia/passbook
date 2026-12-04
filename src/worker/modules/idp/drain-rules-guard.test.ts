import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import {
  claim,
  group,
  membership,
  orgInvitation,
  person,
  rule,
  standardOrg,
} from './access-test-fixtures.ts';
import { drainIdp, reconcileIdp } from './jobs.ts';
import { rig } from './sync-test-fixtures.ts';

beforeEach(() => run(env.DB, 'DELETE FROM idp_dirty'));

const roles = (r: Awaited<ReturnType<typeof rig>>, subject: string) =>
  [...(r.fake.accounts.get(subject)?.roles ?? [])].sort();

async function setup(kind: 'adopted' | 'custom', key: string, delegable = false) {
  const r = await rig();
  const org = await standardOrg(r.f);
  const p = await person(r.f);
  r.fake.addAccount(p.subject);
  await membership(r.f, org.id, p);
  if (kind === 'custom') {
    await group(r.f, key);
    r.fake.groupStore.set(key, {
      kind: 'custom',
      name: `passbook_g_${key}`,
      friendlyName: 'Crew',
      otherClients: 0,
    });
  } else {
    await run(
      env.DB,
      "INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES (?, 'adopted', 'Crew', ?)",
      [key, r.f.clock.now()],
    );
    r.fake.groupStore.set(key, {
      kind: 'adopted',
      name: key,
      friendlyName: 'Crew',
      otherClients: 1,
      delegable,
    });
  }
  await rule(r.f, key, org.id, p.id);
  return { r, p };
}

const ended = (id: string) =>
  all<{ ended_at: number | null }>(env.DB, 'SELECT ended_at FROM idp_group_rules WHERE id = ?', [
    id,
  ]);

describe('drain: adopted rule groups need a delegable sweep', () => {
  it('holds a delegable adopted group while the listing cannot be read, then adds it', async () => {
    const { r, p } = await setup('adopted', 'crew_a', true);
    r.fake.failNext('IDP_UPSTREAM', 'groups');
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console']);
    await reconcileIdp(r.ctx);
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console', 'g:crew_a']);
  });

  it('adds a delegable adopted group when the listing is healthy', async () => {
    const { r, p } = await setup('adopted', 'crew_d', true);
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console', 'g:crew_d']);
  });

  it('holds an adopted group an open invitation claim reaches through the rules', async () => {
    const r = await rig();
    const org = await standardOrg(r.f);
    const admin = await person(r.f);
    const invitee = await person(r.f);
    r.fake.addAccount(invitee.subject);
    await run(
      env.DB,
      "INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES ('crew_e', 'adopted', 'Crew', ?)",
      [r.f.clock.now()],
    );
    r.fake.groupStore.set('crew_e', {
      kind: 'adopted',
      name: 'crew_e',
      friendlyName: 'Crew',
      otherClients: 1,
      delegable: false,
    });
    await rule(r.f, 'crew_e', org.id, admin.id, ['read_only']);
    const inv = await orgInvitation(r.f, org.id, invitee.email, ['read_only'], 5000);
    await claim(r.f, { org: inv }, invitee.subject, r.f.clock.now() + 3000);
    r.fake.failNext('IDP_UPSTREAM', 'groups');
    await drainIdp(r.ctx);
    expect(roles(r, invitee.subject)).toEqual(['console']);
  });

  it('ends the rule and adds nothing when the listing says not delegable', async () => {
    const { r, p } = await setup('adopted', 'crew_b');
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console']);
    const rows = await all<{ id: string }>(
      env.DB,
      'SELECT id FROM idp_group_rules WHERE group_key = ?',
      ['crew_b'],
    );
    expect((await ended(rows[0]?.id ?? ''))[0]?.ended_at).not.toBeNull();
  });

  it('still adds a custom group while the listing fails', async () => {
    const { r, p } = await setup('custom', 'crew_c');
    r.fake.failNext('IDP_UPSTREAM', 'groups');
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console', 'g:crew_c']);
  });
});
