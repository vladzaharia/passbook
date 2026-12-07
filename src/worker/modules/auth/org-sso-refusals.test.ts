// R2a2 item 1: every direct session resolver refuses a scoped org_sso row, on a real row.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fixtures, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { OperationDto } from '../../../shared/contracts/operations.ts';
import { all, first } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { operationRunners } from '../developer/operations.ts';
import {
  exchange,
  exchangeRun,
  nativeSignIn,
  resetFlows,
  sessionRows,
  setCookies,
} from './native-test-fixtures.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { insertOperation, insertScopedSession } from './org-sso-test-fixtures.ts';
import { harness, ISSUER, type Jar, type TestHarness } from './test-support.ts';

const SID = '__Host-wallet_sid';
let h: TestHarness;
const f = () => fixtures(h.env, h.clock);

async function scoped() {
  const org = await makeOrg(f());
  const user = await makeUser(f());
  const session = await insertScopedSession(h.env.DB, {
    userId: user.id,
    orgId: org.id,
    now: h.clock.now(),
  });
  return { org, user, session, jar: new Map([[SID, session.cookieValue]]) as Jar };
}
/** The page's text with scripts, styles and tags removed, so a per-response nonce cannot differ. */
const visible = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const sessionCount = async () =>
  (await first<{ n: number }>(h.env.DB, 'SELECT count(*) AS n FROM sessions'))?.n;

beforeEach(async () => {
  await resetOidcClientCaches(ISSUER);
  h = await harness({ OIDC_REQUIRE_AMR: '', OIDC_NATIVE_REQUIRE_AMR: 'phr' });
  await setOidcTrust(h.env.DB, true);
  await resetFlows(h);
});
afterEach(() => h.restore());

describe('a scoped org_sso row at the direct resolvers', () => {
  it('is refused by the add-an-address confirm page, which reads the held session', async () => {
    const org = await makeOrg(f());
    const user = await makeUser(f());
    const strong = await makeSession(f(), { userId: user.id, amr: 'oidc' });
    const address = `new${Math.random().toString(36).slice(2, 8)}@example.test`;
    const sent = h.mail.length;
    const add = await h.call('/api/v1/me/emails', {
      method: 'POST',
      json: { email: address },
      cookies: new Map([[SID, strong.cookieValue]]) as Jar,
      headers: { 'x-csrf-token': strong.csrf },
    });
    expect(add.status).toBeLessThan(300);
    const token =
      /t=([\w-]+)/.exec(h.mail.slice(sent).find((m) => m.to === address)?.text ?? '')?.[1] ?? '';
    expect(token).not.toBe('');
    const scopedRow = await insertScopedSession(h.env.DB, {
      userId: user.id,
      orgId: org.id,
      now: h.clock.now(),
    });
    const res = await h.call(`/auth/magic?t=${token}`, {
      cookies: new Map([[SID, scopedRow.cookieValue]]) as Jar,
      headers: { accept: 'application/json' },
    });
    expect(res.status).toBe(403);
    expect(visible(await res.text())).not.toMatch(/confirm|verify your/i);
  });

  it('is refused by email link consume, which mints nothing and keeps the row', async () => {
    const { jar, session } = await scoped();
    const res = await h.call('/auth/magic/consume', {
      method: 'POST',
      json: { email: 'a@example.test', code: '123456' },
      cookies: jar,
    });
    await expectProblem(res, 403, 'ORG_SSO_SCOPE');
    expect(setCookies(res).filter((n) => n === SID)).toEqual([]);
    expect((await sessionRows(h)).map((r) => r.id_hash)).toEqual([session.idHash]);
  });

  it('is refused when a step-up reads the held session (heldStepUpUser)', async () => {
    const { jar } = await scoped();
    const res = await h.call('/auth/oidc/start?prompt=login&max_age=0&next=%2Fadmin', {
      cookies: jar,
    });
    await expectProblem(res, 403, 'ORG_SSO_SCOPE');
    expect((await first<{ n: number }>(h.env.DB, 'SELECT count(*) AS n FROM oidc_flows'))?.n).toBe(
      0,
    );
  });
});

describe('a native step-up from a scoped org_sso row', () => {
  const person = () => {
    const id = Math.random().toString(36).slice(2, 10);
    return { sub: `os-${id}`, email: `os${id}@example.test`, name: 'P', groups: ['wallet_users'] };
  };

  it('is refused like an unknown code, with no session minted and the row kept', async () => {
    const { session } = await scoped();
    const run = await nativeSignIn(h, person(), { query: { step_up: '1' } });
    expect(run.code).not.toBeNull();
    const { res } = await exchangeRun(h, run, { extraCookies: { [SID]: session.cookieValue } });
    const unknown = await exchange(h, {
      code: 'no-such-code',
      verifier: run.pkce.verifier,
      binding: run.pkce.binding,
    });
    expect(res.status).toBe(unknown.res.status);
    expect(visible(await res.text())).toBe(visible(await unknown.res.text()));
    expect(setCookies(res).filter((n) => n === SID)).toEqual([]);
    expect((await sessionRows(h)).map((r) => r.id_hash)).toEqual([session.idHash]);
  });

  it('does not say the held session was the reason', async () => {
    const { session } = await scoped();
    const run = await nativeSignIn(h, person(), { query: { step_up: '1' } });
    const { res } = await exchangeRun(h, run, { extraCookies: { [SID]: session.cookieValue } });
    expect(visible(await res.text())).not.toMatch(/org|scope|sso|step|session/i);
  });
});

describe('developer operation sessionOf', () => {
  it('refuses a scoped row with ORG_SSO_SCOPE, not the developer-access refusal', async () => {
    const { user, session } = await scoped();
    const opId = crypto.randomUUID();
    await insertOperation(h.env.DB, {
      id: opId,
      actorSession: session.idHash,
      userId: user.id,
      now: h.clock.now(),
    });
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const run = operationRunners['sandbox.create']?.run;
    await expect(
      run?.(ctx, { id: opId, attempt: 1 } as unknown as OperationDto, 'lease'),
    ).rejects.toMatchObject({ code: 'ORG_SSO_SCOPE' });
    expect(await sessionCount()).toBe(1);
    expect(await all(h.env.DB, 'SELECT 1 FROM operations WHERE id = ?', [opId])).toHaveLength(1);
  });
});
