import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { group, membership, person, rule, standardOrg } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { rig } from './sync-test-fixtures.ts';

beforeEach(() => run(env.DB, 'DELETE FROM idp_dirty'));

const roles = (r: Awaited<ReturnType<typeof rig>>, subject: string) =>
  [...(r.fake.accounts.get(subject)?.roles ?? [])].sort();

async function setup(kind: 'adopted' | 'custom', key: string) {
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
      delegable: false,
    });
  }
  await rule(r.f, key, org.id, p.id);
  return { r, p };
}

describe('drain: adopted rule groups need a delegable sweep', () => {
  it('does not add an adopted group while the listing cannot be read', async () => {
    const { r, p } = await setup('adopted', 'crew_a');
    r.fake.failNext('IDP_UPSTREAM', 'groups');
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console']);
  });

  it('ends the rule and adds nothing when the listing says not delegable', async () => {
    const { r, p } = await setup('adopted', 'crew_b');
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console']);
  });

  it('still adds a custom group while the listing fails', async () => {
    const { r, p } = await setup('custom', 'crew_c');
    r.fake.failNext('IDP_UPSTREAM', 'groups');
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['console', 'g:crew_c']);
  });
});
