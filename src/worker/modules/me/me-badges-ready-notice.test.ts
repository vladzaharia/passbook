import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { grantScanMembership } from '../scan/test-kit.ts';
import {
  captureMail,
  codeOf,
  firstBody,
  NEW_PIN,
  putPin,
  setupFirstSet,
} from './first-set-test-fixtures.ts';

let h: TestHarness;
let mail: ReturnType<typeof captureMail>;
beforeEach(async () => {
  h = await harness();
  mail = captureMail(h);
});
afterEach(() => h.restore());

describe('Badge ready notice', () => {
  it('goes to the admins once, when the holder first sets a PIN, and the holder reads pin_set', async () => {
    const s = await setupFirstSet(h);
    const admin = await makeUser(s.f, { primaryEmail: 'boss@org.test' });
    await grantScanMembership(s.f, s.org.id, admin.id);
    mail.length = 0;
    const res = await putPin(h, s.staff.id, s.session.headers, firstBody(s.badgeId));
    expect(res.status).toBe(200);
    const ready = mail.filter((m) => m.subject.includes('Badge ready'));
    expect(ready.map((m) => m.to)).toEqual(['boss@org.test']);
    expect(mail.filter((m) => m.to === 'holder@org.test')).toHaveLength(1);
    expect(mail.filter((m) => m.to === 'holder@org.test')[0]?.subject).not.toContain('Badge ready');
    for (const m of mail) expect(m.text).not.toContain(NEW_PIN);
    // The code is spent: a second first-set is refused and mails nothing more.
    const again = await putPin(h, s.staff.id, s.session.headers, firstBody(s.badgeId));
    expect(again.status).toBe(403);
    expect(await codeOf(again)).toBe('SETUP_CODE_INVALID');
    expect(mail.filter((m) => m.subject.includes('Badge ready'))).toHaveLength(1);
  });
});
