import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type ResolveKit, resolveKit, tagRead } from './badge-resolve-test-fixtures.ts';
import { setPass } from './test-kit.ts';

let bk: ResolveKit;
beforeAll(async () => {
  bk = await resolveKit();
});

const refused = (cause: string) => ({ ok: false, code: 'BADGE_NOT_ACCEPTED', cause });
const now = () => bk.kit.clock.now();
const activeLink = (passId: string) =>
  first<{ id: string; staff_id: string }>(
    bk.db,
    'SELECT id, staff_id FROM scan_staff_badges WHERE pass_id = ? AND ended_at IS NULL',
    [passId],
  );

/** A user and a pass issued to their address (issue claims it), with a person tag anchored on it. */
async function personWithTag() {
  const user = await makeUser(bk.kit.fx);
  const owned = await bk.pass({ holderEmail: user.primaryEmail });
  expect(await ownerOf(owned.id)).toBe(user.id);
  const tag = await bk.basicTag(owned, { userId: user.id, boundAt: now() });
  return { user: user.id, owned, tag };
}

/** A pass issued to an address no account had yet: unowned. */
async function unclaimedPass() {
  const email = `later-${bk.kit.fx.ids.token(6).toLowerCase()}@example.com`;
  const pass = await bk.pass({ holderEmail: email });
  expect(await ownerOf(pass.id)).toBeNull();
  return { pass, email };
}

/** The user verifies the address and claims the pass: a first claim keeps its link (0393). */
async function claim(passId: string, email: string, userId: string) {
  await run(
    bk.db,
    "INSERT INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'admin', ?)",
    [email, userId, now()],
  );
  await setPass(bk.kit, passId, 'owner_user_id = ?', [userId]);
}

const ownerOf = async (passId: string) =>
  (
    await first<{ o: string | null }>(bk.db, 'SELECT owner_user_id AS o FROM passes WHERE id = ?', [
      passId,
    ])
  )?.o;

describe('BL7 H1: only the bindings the link accepted count', () => {
  it('a person tag bound before the link is refused once the holder claims the pass later', async () => {
    const { user, tag: personTag } = await personWithTag();
    const { pass, email } = await unclaimedPass();
    const passTag = await bk.basicTag(pass, { boundAt: now() });
    const staffId = await bk.linkTo(pass);
    await claim(pass.id, email, user);
    expect((await activeLink(pass.id))?.staff_id).toBe(staffId);

    expect(await bk.resolve(tagRead(personTag.uid))).toEqual(refused('tag_not_accepted'));
    expect(await bk.resolve(tagRead(passTag.uid))).toMatchObject({
      ok: true,
      staffId,
      passId: pass.id,
    });
  });

  it('a person tag accepted on an owned pass works', async () => {
    const { owned, tag } = await personWithTag();
    const staffId = await bk.linkTo(owned);
    expect(await bk.resolve(tagRead(tag.uid))).toMatchObject({ ok: true, staffId });
  });

  it('L4: unlinking one of a person’s two badges does not move their tag to the other', async () => {
    const { user, owned: p1, tag } = await personWithTag();
    await bk.linkTo(p1);
    const { pass: p2, email } = await unclaimedPass();
    const y = await bk.linkTo(p2);
    await claim(p2.id, email, user);
    expect((await activeLink(p2.id))?.staff_id).toBe(y);
    expect(await bk.resolve(tagRead(tag.uid))).toEqual(refused('tag_ambiguous'));

    const x = await activeLink(p1.id);
    expect(await bk.end(x?.id ?? '', 'unlinked', now())).toBe(true);
    expect(await bk.resolve(tagRead(tag.uid))).toEqual(refused('tag_not_accepted'));
  });

  it('a tag the link did not accept is refused even if bound before it', async () => {
    const pass = await bk.pass();
    const tag = await bk.basicTag(pass, { boundAt: now() });
    bk.kit.clock.advance(1000);
    const staff = await bk.kit.staff('manager');
    expect((await bk.link(staff.id, pass.id, { accept: [] })).ok).toBe(true);
    expect(await bk.resolve(tagRead(tag.uid))).toEqual(refused('tag_not_accepted'));
  });
});
