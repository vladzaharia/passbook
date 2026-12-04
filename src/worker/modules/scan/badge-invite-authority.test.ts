import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { type Bo7Kit, bo7Kit } from './badge-bo7-fixtures.ts';

let t: Bo7Kit;
let badge: { id: string; passId: string };

beforeEach(async () => {
  t = await bo7Kit();
  const linked = await t.k.link();
  badge = { id: linked.body.id, passId: linked.passId };
});

const tables = ['scan_staff_badges', 'scan_staff', 'scan_staff_badge_tags', 'passes'];
const snapshot = () => Promise.all(tables.map(t.k.dump));
const problemCode = async (res: Response) => ((await res.json()) as { code?: string }).code;

describe('invite by API key', () => {
  it('lets a scanning:admin key resend, writing audit rows and nothing else', async () => {
    const before = await snapshot();
    const res = await t.asKey(['scanning:admin'], 'POST', `badges/${badge.id}/invite`);
    expect(res.status).toBe(200);
    expect(await snapshot()).toEqual(before);
    const audits = await t.k.dump('audit_log');
    expect(audits).toContain('scan_staff.badge_invite');
    expect(t.k.mail.length).toBeGreaterThan(0);
  });

  it('refuses a key that only reads', async () => {
    const before = await snapshot();
    const res = await t.asKey(['scanning:read'], 'POST', `badges/${badge.id}/invite`);
    expect(res.status).toBe(403);
    expect(await snapshot()).toEqual(before);
  });

  it('answers a Test key on a Live badge as an unknown badge', async () => {
    const res = await t.asKey(['scanning:admin'], 'POST', `badges/${badge.id}/invite`, {
      mode: 'test',
    });
    expect(res.status).toBe(404);
  });

  it('leaves every credential write to a person: a key cannot link, issue a code, reset or dismiss', async () => {
    const pass = await t.k.b.pass({ holderEmail: 'someone@org.test' });
    const before = await snapshot();
    const attempts = [
      ['POST', 'badges', { passId: pass.id, acceptedTags: [] }],
      ['POST', `badges/${badge.id}/setup-code`, undefined],
      ['POST', 'badge-pin/reset', {}],
      ['POST', `badges/${badge.id}/review/dismiss`, undefined],
      ['DELETE', `badges/${badge.id}`, undefined],
    ] as const;
    for (const [method, sub, body] of attempts) {
      const res = await t.asKey(['scanning:admin'], method, sub, { body });
      expect(res.status, `${method} ${sub}`).toBe(401);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('badge reads are session-only: a key gets 401 (L5)', async () => {
    expect((await t.asKey(['scanning:admin'], 'GET', 'badges')).status).toBe(401);
  });
});

describe('BADGE_READY', () => {
  const inviteRes = () => t.asSession('live', 'POST', `badges/${badge.id}/invite`);

  it('is refused for a badge with a PIN and a Wallet save', async () => {
    await t.k.setPin('FRAGMENT-a');
    await t.googleSave(badge.passId);
    const res = await inviteRes();
    expect(res.status).toBe(409);
    expect(await problemCode(res)).toBe('BADGE_READY');
  });

  it('is not raised for a PIN without a Wallet save', async () => {
    await t.k.setPin('FRAGMENT-a');
    expect((await inviteRes()).status).toBe(200);
  });

  it('is not raised for a Wallet save without a PIN', async () => {
    await t.googleSave(badge.passId);
    expect((await inviteRes()).status).toBe(200);
  });

  it('is not raised for a Test badge, whatever the Live person has', async () => {
    const test = await t.testBadge();
    await t.k.setPin('FRAGMENT-a');
    await t.googleSave(test.passId, 'test');
    expect((await t.asSession('test', 'POST', `badges/${test.id}/invite`)).status).toBe(200);
  });
});

describe('invite across orgs', () => {
  it('answers a badge of another org exactly as it answers an unknown id', async () => {
    const foreignStaff = await t.k.b.foreignStaff();
    const foreignPass = await t.k.b.foreignPass();
    const foreign = await t.k.b.link(foreignStaff.id, foreignPass.id, {
      orgId: t.k.b.foreignOrg.id,
      id: 'foreign-badge',
    });
    expect(foreign.ok).toBe(true);
    const mine = await t.asSession('live', 'POST', 'badges/foreign-badge/invite');
    const unknown = await t.asSession('live', 'POST', 'badges/no-such-badge/invite');
    expect(mine.status).toBe(404);
    expect(unknown.status).toBe(404);
    const [mineCode, unknownCode] = [await problemCode(mine), await problemCode(unknown)];
    expect(mineCode).toBe(unknownCode);
    expect(mineCode).toBe('BADGE_NOT_FOUND');
  });

  it('answers a badge of the same org but another person as an unknown id too', async () => {
    const other = await makeScanStaff(t.k.b.kit.fx, { orgId: t.orgId, role: 'door' });
    const res = await t.req(
      t.session('live'),
      'POST',
      t.q(`scan-staff/${other.id}/badges/${badge.id}/invite`),
    );
    expect(res.status).toBe(404);
    expect(await problemCode(res)).toBe('BADGE_NOT_FOUND');
  });
});
