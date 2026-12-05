import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEGAL_LINKS } from '../../../shared/copy/legal-links.ts';
import { baseUrl } from '../../platform/env.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { firstBody, GOOD, NEW_PIN, putPin } from '../me/first-set-test-fixtures.ts';
import { noticeScene } from './badge-notices-test-fixtures.ts';
import { formatSetupCode } from './badge-setup.ts';

const CHANGED_PIN = '715926';
// The shell's Terms and Privacy footer is the same in every mail; the checks are about the body's links.
const LEGAL = new Set<string>(LEGAL_LINKS.map((l) => l.url));
type Full = { to: string; subject: string; text: string; html?: string };

let h: TestHarness;
let n: Awaited<ReturnType<typeof noticeScene>>;
let all: Full[];
let issuedCode: string;

afterAll(() => h.restore());

/** Every Live notice kind, through the real routes, with the mail binding keeping the whole message. */
beforeAll(async () => {
  h = await harness();
  n = await noticeScene(h);
  all = [];
  Object.assign(h.env, {
    EMAIL: { send: async (m: Full) => void all.push(m) },
  });
  const first = await n.adminCall('live', 'POST', 'badges', {
    passId: (await n.freshPass()).id,
    acceptedTags: [],
  });
  issuedCode = ((await first.json()) as { setupCode: string }).setupCode;
  expect(first.status).toBe(201);
  expect(issuedCode).toBeTruthy();
  await n.adminCall('live', 'POST', `badges/${n.s.badgeId}/invite`);
  await n.s.issue(n.s.badgeId);
  await putPin(h, n.s.staff.id, n.s.session.headers, firstBody(n.s.badgeId));
  h.clock.advance(1000);
  await putPin(h, n.s.staff.id, n.s.session.headers, {
    current: NEW_PIN,
    pin: CHANGED_PIN,
  });
  await n.adminCall('live', 'POST', 'badge-pin/reset', {});
  await h.call(`/api/v1/me/badges/${n.s.staff.id}/not-me`, {
    method: 'POST',
    headers: { ...n.s.session.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ badgeId: n.s.badgeId }),
  });
  await n.adminCall('live', 'DELETE', `badges/${n.s.badgeId}`);
}, 120_000);

const whole = (m: Full) => `${m.subject}\n${m.text}\n${m.html ?? ''}`;
const decode = (s: string) => s.replaceAll('&amp;', '&');
const linksOf = (m: Full) =>
  decode(`${m.text}\n${m.html ?? ''}`).match(/https?:\/\/[^\s"'<>)]+/g) ?? [];

describe('every Live badge notice', () => {
  it('covers each event, so the checks below read real mail', () => {
    expect(all.length).toBeGreaterThanOrEqual(10);
    expect(all.some((m) => m.subject === 'Badge PIN reported as not theirs in Acme')).toBe(true);
    expect(all.some((m) => m.subject === 'Your pass is no longer a staff badge')).toBe(true);
  });

  it('never contains the setup code the link issued, raw or as shown', () => {
    const raw = issuedCode.replaceAll('-', '');
    expect(raw.length).toBeGreaterThan(4);
    for (const m of all) {
      expect(whole(m), m.subject).not.toContain(raw);
      expect(whole(m), m.subject).not.toContain(formatSetupCode(raw));
    }
  });

  it('never contains a code or PIN a person typed', () => {
    for (const m of all)
      for (const secret of [GOOD, NEW_PIN, CHANGED_PIN]) expect(whole(m)).not.toContain(secret);
  });

  it('puts every link on the canonical origin, on an allowed path, without a fragment', () => {
    const base = baseUrl(h.env);
    const orgId = n.s.org.id;
    const staffId = n.s.staff.id;
    // Buddy images are assets, not links.
    const links = all
      .flatMap(linksOf)
      .filter((l) => !new URL(l).pathname.startsWith('/email/') && !LEGAL.has(l));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      const url = new URL(link);
      expect(url.origin, link).toBe(new URL(base).origin);
      expect(url.hash, link).toBe('');
      const allowed =
        (url.pathname === '/account/badges/setup' && /^\?badge=[\w-]+$/.test(url.search)) ||
        (url.pathname === `/admin/o/${orgId}/scanning` &&
          url.search === `?tab=staff&staffId=${staffId}`);
      expect(allowed, link).toBe(true);
    }
  });

  it('sends the set-up link to the holder and never to an admin', () => {
    const withSetup = all.filter((m) =>
      linksOf(m).some((l) => l.includes('/account/badges/setup')),
    );
    expect(withSetup.length).toBeGreaterThan(0);
    for (const m of withSetup) expect(m.to, m.subject).toBe('holder@org.test');
  });
});
