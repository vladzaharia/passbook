import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { bare, type NeverKit, neverKit } from './badge-setup-never-test-fixtures.ts';

let k: NeverKit;
let logged: string[];

beforeEach(async () => {
  k = await neverKit();
  logged = [];
  for (const level of ['log', 'debug', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
});
afterEach(() => vi.restoreAllMocks());

/** Every sink the code must stay out of, as one searchable text. */
async function sinks() {
  return [
    logged.join('\n'),
    k.mail.join('\n'),
    await k.dump('audit_log'),
    await k.dump('idempotent_requests'),
    await k.dump('scan_staff_badges'),
    await k.dump('scan_staff'),
  ].join('\n');
}

/** Links with a key, takes a new code, resets with a badge id: three routes that each show a code once. */
async function showEveryCode() {
  const { body } = await k.link({ 'idempotency-key': 'never-link' });
  const again = (await (await k.newCode(body.id, { 'idempotency-key': 'never-new' })).json()) as {
    setupCode: string;
  };
  await k.setPin('FRAGMENT-a');
  const out = (await (
    await k.reset({ badgeId: body.id }, { 'idempotency-key': 'never-reset' })
  ).json()) as { setup: { setupCode: string } };
  return { badgeId: body.id, shown: [body.setupCode, again.setupCode, out.setup.setupCode] };
}

describe('BO4 the setup code never reaches a sink', () => {
  it('shows each route a distinct code to test against', async () => {
    const { shown } = await showEveryCode();
    for (const code of shown) expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(new Set(shown).size).toBe(3);
  });

  it('keeps every code out of logs, audit rows, idempotency records, mail and tables', async () => {
    const { shown } = await showEveryCode();
    const text = await sinks();
    expect(await k.b.countOf('idempotent_requests')).toBeGreaterThanOrEqual(3);
    expect(
      await k.b.countOf('audit_log', 'action = ?', ['scan_staff.badge_setup_code']),
    ).toBeGreaterThan(0);
    expect(logged.length).toBeGreaterThan(0);
    expect(k.mail.length).toBeGreaterThan(0);
    expect(await k.dump('audit_log')).toContain('scan_staff.badge_setup_code');
    for (const code of shown) {
      expect(text).not.toContain(code);
      expect(text).not.toContain(bare(code));
    }
  });

  it('keeps a code out of the logs of a replay and of a refused call', async () => {
    const { body } = await k.link({ 'idempotency-key': 'never-replay' });
    await k.link({ 'idempotency-key': 'never-replay' });
    await k.setPin('FRAGMENT-b');
    await k.newCode(body.id);
    expect(logged.join('\n')).toContain('scan.');
    expect(logged.join('\n')).not.toContain(bare(body.setupCode));
  });
});

describe('BO4 reads never carry the setup code', () => {
  it('leaves the badge list, one badge and the preview without a code field or value', async () => {
    const { body, passId } = await k.link();
    const code = bare(body.setupCode);
    const list = await (await k.call('GET', 'badges')).text();
    const one = await (await k.call('GET', `badges/${body.id}`)).text();
    const preview = await (await k.call('GET', `badges/preview?passId=${passId}`)).text();
    expect(list).toContain(body.id);
    expect(one).toContain(body.id);
    expect(preview).toContain('holderMismatch');
    expect(code).toHaveLength(8);
    for (const text of [list, one, preview]) {
      expect(text).not.toContain(code);
      // `onboarding.setupExpiresAt` is a timestamp, not a code: it is the one allowed mention.
      expect(text.replace(/"setupExpiresAt":(\d+|null)/g, '')).not.toMatch(/setup/i);
    }
  });

  it('leaves /me/badges without a code field or value for the holder', async () => {
    const holder = await makeUser(k.b.kit.fx, { primaryEmail: 'owner@org.test' });
    const { body, passId } = await k.link({}, 'owner@org.test');
    await run(k.b.db, 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [holder.id, passId]);
    const res = await k.app.request(
      'https://wallet.test/api/v1/me/badges',
      { headers: k.fake.session({ userId: holder.id, roles: ['user'], authTime: k.now() }) },
      k.b.kit.env,
    );
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain(body.id);
    expect(text).not.toContain(bare(body.setupCode));
    // `onboarding.setupCodeExpiresAt` is a timestamp, not a code: the one allowed mention.
    expect(text.replace(/"setupCodeExpiresAt":(\d+|null)/g, '')).not.toMatch(/setup/i);
  });
});
