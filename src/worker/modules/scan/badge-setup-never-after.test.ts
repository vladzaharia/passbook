import { beforeEach, describe, expect, it } from 'vitest';
import { grantedBatch } from '../../platform/authority.ts';
import { run } from '../../platform/db.ts';
import { setupCodeMatches } from './badge-setup.ts';
import { prepareSetup, shownOnce } from './badge-setup-issue.ts';
import { type NeverKit, neverKit } from './badge-setup-never-test-fixtures.ts';
import { addSetupCodeSet, getBadgeSetup } from './repo-badge-setup.ts';

let k: NeverKit;
beforeEach(async () => {
  k = await neverKit();
});

const matches = async (id: string, code: string) => {
  const s = await getBadgeSetup(k.b.db, k.b.kit.org.id, id);
  if (!s?.hash || s.macVersion === null || s.issuedAt === null) return false;
  return setupCodeMatches(
    k.b.kit.env,
    { hash: s.hash, macVersion: s.macVersion },
    { orgId: k.b.kit.org.id, badgeId: id, issuedAt: s.issuedAt, code },
  );
};
const codeIn = async (res: Response) =>
  (await res.json()) as { setupCode?: string | null; setup?: { setupCode?: string | null } };

/** Puts a live code on a link beside whatever PIN state the test set up; returns the code as shown. */
const plant = async (badgeId: string) => {
  const { ctx, org } = k.b.kit;
  const prepared = await prepareSetup(ctx, {
    orgId: org.id,
    badgeId,
    staffId: k.staffId,
    issuedByUserId: null,
  });
  const g = await k.b.grantIn('live', 'org_mode.scan.badge.setup_code');
  addSetupCodeSet(g, { badgeId, ...prepared.columns });
  await grantedBatch(k.b.db, [g]);
  return shownOnce(prepared).setupCode ?? '';
};

describe('BO4 no code once it cannot work', () => {
  it('answers no code while a badge PIN exists', async () => {
    const { body } = await k.link();
    expect((await k.codeRow(body.id))?.hash).not.toBeNull();
    await k.setPin('FRAGMENT-a');
    const res = await k.newCode(body.id);
    const text = await res.text();
    expect(res.status).toBe(409);
    expect(text).not.toMatch(/"setupCode"/);
    expect(text).not.toContain((body.setupCode ?? '?').replace('-', ''));
    expect((await k.codeRow(body.id))?.hash).toBeNull();
  });

  it('answers no code after a reset without a badge id, and keeps none stored', async () => {
    const { body } = await k.link();
    expect((await k.codeRow(body.id))?.hash).not.toBeNull();
    const res = await k.reset({});
    const out = await codeIn(res);
    expect(res.status).toBe(200);
    expect(out.setup?.setupCode ?? null).toBeNull();
    expect(out).toMatchObject({ badgePinSet: false });
    expect((await k.codeRow(body.id))?.hash).toBeNull();
  });

  it('answers no code on an ended link, from the new-code route and from reset', async () => {
    const { body } = await k.link();
    expect((await k.codeRow(body.id))?.hash).not.toBeNull();
    await k.call('DELETE', `badges/${body.id}`);
    const fresh = await k.newCode(body.id);
    expect(fresh.status).toBe(404);
    expect(await fresh.text()).not.toMatch(/"setupCode"/);
    const out = await codeIn(await k.reset({ badgeId: body.id }));
    expect(out.setup?.setupCode ?? null).toBeNull();
    expect((await k.codeRow(body.id))?.hash).toBeNull();
  });

  it('refuses to put a code on an ended link, whichever way it is written', async () => {
    const { body } = await k.link();
    await k.call('DELETE', `badges/${body.id}`);
    await expect(
      run(
        k.b.db,
        'UPDATE scan_staff_badges SET setup_code_hash = ?, setup_mac_version = 1, setup_issued_at = ?, setup_expires_at = ? WHERE id = ?',
        ['x', k.now(), k.now() + 1, body.id],
      ),
    ).rejects.toThrow(/badge_ended|badge_setup_shape/);
    expect((await k.codeRow(body.id))?.hash).toBeNull();
  });
});

describe('BO4 a code that was shown stops working', () => {
  it('kills the old code on each new code', async () => {
    const { body } = await k.link();
    const seen = [body.setupCode ?? ''];
    for (let i = 0; i < 3; i += 1) {
      seen.push((await codeIn(await k.newCode(body.id))).setupCode ?? '');
      for (const old of seen.slice(0, -1)) expect(await matches(body.id, old)).toBe(false);
      expect(await matches(body.id, seen.at(-1) ?? '')).toBe(true);
    }
    expect(new Set(seen).size).toBe(seen.length);
  });

  // A link on a person with a PIN issues no code, so the live code is planted through the repo function.
  it.each([
    ['a PIN set', null, 'FRAGMENT-a'],
    ['a PIN cleared', 'FRAGMENT-first', null],
    ['a PIN replaced', 'FRAGMENT-first', 'FRAGMENT-b'],
  ])('kills a live code on %s', async (_name, before, after) => {
    await k.setPin(before);
    const { body } = await k.link();
    const seen = await plant(body.id);
    expect((await k.codeRow(body.id))?.hash).not.toBeNull();
    expect(await matches(body.id, seen)).toBe(true);
    await k.setPin(after);
    expect((await k.codeRow(body.id))?.hash).toBeNull();
    expect(await matches(body.id, seen)).toBe(false);
    await k.setPin(null);
    await k.newCode(body.id);
    expect(await matches(body.id, seen)).toBe(false);
  });

  it('issues and stores no code on a link for a person with a PIN', async () => {
    await k.setPin('FRAGMENT-a');
    const { res, body } = await k.link();
    expect(res.status).toBe(201);
    expect(body.setupCode).toBeNull();
    expect((await k.codeRow(body.id))?.hash).toBeNull();
  });

  it('kills a seen code on a plain reset', async () => {
    const { body } = await k.link();
    expect(await matches(body.id, body.setupCode ?? '')).toBe(true);
    await k.reset({});
    expect((await k.codeRow(body.id))?.hash).toBeNull();
    await k.newCode(body.id);
    expect(await matches(body.id, body.setupCode ?? '')).toBe(false);
  });
});

describe('BO4 a replay never shows the code again', () => {
  it('answers null for a replayed link, new code and reset with badge id', async () => {
    const headers = (key: string) => ({ 'idempotency-key': key });
    const { body, passId } = await k.link(headers('never-a'));
    expect(body.setupCode).not.toBeNull();
    const again = await k.call('POST', 'badges', { passId, acceptedTags: [] }, headers('never-a'));
    expect((await codeIn(again)).setupCode ?? null).toBeNull();

    expect((await codeIn(await k.newCode(body.id, headers('never-b')))).setupCode).not.toBeNull();
    const replayed = await codeIn(await k.newCode(body.id, headers('never-b')));
    expect(replayed.setupCode ?? null).toBeNull();

    await k.setPin('FRAGMENT-a');
    const first = await codeIn(await k.reset({ badgeId: body.id }, headers('never-c')));
    expect(first.setup?.setupCode).toBeTruthy();
    const replay = await codeIn(await k.reset({ badgeId: body.id }, headers('never-c')));
    expect(replay.setup?.setupCode ?? null).toBeNull();
    expect(await matches(body.id, first.setup?.setupCode ?? '')).toBe(true);
  });
});

describe('BO4 issuing and clearing a code move no auth epoch', () => {
  it('leaves epoch and bump alone on a new code and on a direct clear (the link itself bumps)', async () => {
    const { body } = await k.link();
    const before = await k.b.marks(k.staffId);
    await k.newCode(body.id);
    expect(await k.b.marks(k.staffId)).toEqual(before);
    await run(
      k.b.db,
      `UPDATE scan_staff_badges SET setup_code_hash = NULL, setup_mac_version = NULL, setup_issued_at = NULL,
         setup_expires_at = NULL, setup_issued_by_user_id = NULL WHERE id = ?`,
      [body.id],
    );
    expect((await k.codeRow(body.id))?.hash).toBeNull();
    expect(await k.b.marks(k.staffId)).toEqual(before);
  });
});
