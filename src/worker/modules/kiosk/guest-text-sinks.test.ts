import { beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { GUEST_CODE_SENTINEL, QUAD_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { paperTicket } from '../prints/paper.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let tpl: string;
let testTpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  const make = (releaseModes?: readonly ('live' | 'test')[]) =>
    kit.scanTemplate(
      'Guest sinks',
      { actions: [CHECK_IN], access: ACCESS, roles: { guestCode: 'memberNo' } },
      {
        ...(releaseModes ? { releaseModes } : {}),
        passStyle: {
          generic: {
            primaryFields: [{ key: 'name', label: 'Member', value: '' }],
            secondaryFields: [
              { key: 'code', label: 'Code', value: '' },
              { key: 'quad', label: 'QuadCode', value: '' },
            ],
          },
        },
        email: { subject: 'Code {{memberNo}}' },
        bindings: [
          { to: { field: 'code' }, value: '{{memberNo}}' },
          { to: { field: 'quad' }, value: '{{pass.quadCode}}', omitIfEmpty: true },
        ],
      },
    );
  tpl = await make();
  testTpl = await make(['live', 'test']);
}, 30_000);

describe('stored placeholders never reach an email or a paper', () => {
  it('opens the guest code in the subject and drops the placeholders from the body and the paper', async () => {
    const issued = await kit.scanPass(tpl, { plan: 'guest' });
    const pass = await getPass(kit.env.DB, issued.id);
    if (!pass) throw new Error('pass missing');
    const guest = (await guestTextOfPass(kit.ctx, pass)) as string;
    expect(guest).toMatch(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);

    const { outboxId } = await enqueuePassEmail(jobCtxOf(kit), {
      passId: pass.id,
      to: 'guest@example.com',
      attach: false,
      expected: pass,
    });
    await handleEmailSend({ kind: 'email.send', outboxId }, jobCtxOf(kit));
    const sent = kit.mailer.sent.at(-1);
    if (!sent) throw new Error('nothing sent');
    expect(sent.subject).toBe(`Code ${guest}`);
    const mail = JSON.stringify(sent);
    expect(mail).not.toContain(GUEST_CODE_SENTINEL);
    expect(mail).not.toContain(QUAD_CODE_SENTINEL);

    for (const audience of ['holder', 'staff'] as const) {
      const ticket = await paperTicket(kit.ctx, pass, audience);
      expect(ticket).not.toBeNull();
      const paper = JSON.stringify(ticket?.content);
      expect(paper).not.toContain(GUEST_CODE_SENTINEL);
      expect(paper).not.toContain(QUAD_CODE_SENTINEL);
    }
  });
});

describe('the test inbox keeps no code at rest', () => {
  it('stores a captured row with no guest code in any column, in any form', async () => {
    const issued = await kit.scanPass(testTpl, { plan: 'guest' }, { mode: 'test' });
    const pass = await getPass(kit.env.DB, issued.id);
    if (!pass) throw new Error('pass missing');
    expect(pass.mode).toBe('test');
    const guest = (await guestTextOfPass(kit.ctx, pass)) as string;
    expect(guest).toMatch(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);

    const { outboxId } = await enqueuePassEmail(jobCtxOf(kit), {
      passId: pass.id,
      to: 'guest@example.com',
      attach: false,
      expected: pass,
    });
    await handleEmailSend({ kind: 'email.send', outboxId }, jobCtxOf(kit));
    const rows = await all(kit.env.DB, 'SELECT * FROM captured_emails WHERE pass_id = ?', [
      pass.id,
    ]);
    expect(rows).toHaveLength(1);
    const stored = JSON.stringify(rows).toLowerCase();
    for (const form of [guest, guest.replace(' ', ''), guest.replace(' ', '-')])
      expect(stored).not.toContain(form.toLowerCase());
    expect(stored).not.toContain(GUEST_CODE_SENTINEL.toLowerCase());
    expect(stored).not.toContain(QUAD_CODE_SENTINEL.toLowerCase());
  });
});

describe('no placeholder reaches an email body', () => {
  it.each([
    ['a guest pass', { plan: 'guest' }],
    ['a member pass', { plan: 'gold', memberName: 'Bo' }],
  ])('%s: html and text hold neither placeholder', async (_name, input) => {
    const issued = await kit.scanPass(tpl, input);
    const pass = await getPass(kit.env.DB, issued.id);
    if (!pass) throw new Error('pass missing');
    const { outboxId } = await enqueuePassEmail(jobCtxOf(kit), {
      passId: pass.id,
      to: 'holder@example.com',
      attach: false,
      expected: pass,
    });
    await handleEmailSend({ kind: 'email.send', outboxId }, jobCtxOf(kit));
    const sent = kit.mailer.sent.at(-1);
    if (!sent) throw new Error('nothing sent');
    for (const body of [sent.html, sent.text])
      for (const placeholder of ['[[pb-quad-code]]', '[[pb-guest-code]]'])
        expect(body).not.toContain(placeholder);
  });
});
