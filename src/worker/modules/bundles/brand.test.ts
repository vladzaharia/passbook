import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, linkToken } from '../../../../test/helpers/index.ts';
import { BundleSchema } from '../../../shared/contracts/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { bundleBrandId } from './brand.ts';
import { seedBundlePrincipal } from './test-auth-fixtures.ts';

const ORIGIN = 'https://wallet.test';
const BRAND = 'Kids Club Brand';
const fake = fakeAuth(ORIGIN);
let kit: Kit;
let app: ReturnType<typeof createApp>;
const brandId = '01940000-0000-7000-8000-00000000b001';
const otherBrandId = '01940000-0000-7000-8000-00000000b002';

beforeAll(async () => {
  kit = await setupKit();
  app = createApp({ stores: fake.stores, clock: kit.clock });
  const now = kit.clock.now();
  for (const [id, name, branding] of [
    [brandId, BRAND, '{"supportEmail":"kids@example.com"}'],
    [otherBrandId, 'Other Brand', '{}'],
  ]) {
    await run(
      kit.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, kit.org.id, name, branding, now, now],
    );
  }
});

const get = (path: string) => app.request(`${ORIGIN}${path}`, {}, kit.env);
const post = async (path: string, body: unknown) => {
  const headers = { ...fake.admin(), 'content-type': 'application/json' };
  await seedBundlePrincipal(kit, fake, headers);
  return app.request(
    `${ORIGIN}/api/v1${path}`,
    { method: 'POST', headers, body: JSON.stringify(body) },
    kit.env,
  );
};
const bundleOf = (passIds: string[], extra: Record<string, unknown> = {}) =>
  post('/bundles', { orgId: kit.org.id, name: 'Family', passIds, ...extra });

describe('the pass page', () => {
  it('names the org for an org pass and the brand for a brand pass', async () => {
    const plain = await kit.pass();
    const branded = await kit.pass({ brandId });
    const orgHtml = await (await get(`/p/${await linkToken(kit.env, plain)}`)).text();
    const brandHtml = await (await get(`/p/${await linkToken(kit.env, branded)}`)).text();
    expect(orgHtml).not.toContain(BRAND);
    expect(brandHtml).toContain(BRAND);
    expect(brandHtml).toContain('kids@example.com');
  });
});

describe('the pass email', () => {
  it('writes under the brand for a brand pass and the org for an org pass', async () => {
    const send = async (brand: string | null) => {
      const pass = await kit.pass({ holderEmail: 'h@example.com', brandId: brand });
      const queued = await enqueuePassEmail(jobCtxOf(kit), {
        passId: pass.id,
        to: 'h@example.com',
        attach: false,
        expected: pass,
      });
      await handleEmailSend({ kind: 'email.send', outboxId: queued.outboxId }, jobCtxOf(kit));
      return kit.mailer.sent.at(-1);
    };
    const org = await send(null);
    const brand = await send(brandId);
    expect(org?.subject).toBe(`Your ${kit.org.name} pass`);
    expect(org?.html).not.toContain(BRAND);
    expect(brand?.subject).toBe(`Your ${BRAND} pass`);
    expect(brand?.html).toContain(BRAND);
  });
});

describe('the pass email sender', () => {
  it('replies only to a confirmed address and never writes under a platform name', async () => {
    const lookalike = '01940000-0000-7000-8000-00000000b003';
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, created_at, updated_at) VALUES (?, ?, 'PassBook Support', '{"supportEmail":"kids@example.com"}', ?, ?)`,
      [lookalike, kit.org.id, now, now],
    );
    await run(
      kit.env.DB,
      `INSERT INTO org_reply_to (org_id, address, confirmed_at) VALUES (?, 'org-help@example.com', ?)`,
      [kit.org.id, now],
    );
    const send = async (brand: string) => {
      const pass = await kit.pass({ holderEmail: `${brand}@sender.test`, brandId: brand });
      const queued = await enqueuePassEmail(jobCtxOf(kit), {
        passId: pass.id,
        to: `${brand}@sender.test`,
        attach: false,
        expected: pass,
      });
      await handleEmailSend({ kind: 'email.send', outboxId: queued.outboxId }, jobCtxOf(kit));
      return kit.mailer.sent.at(-1);
    };
    const plain = await send(brandId);
    expect(plain?.replyTo).toBeUndefined();
    expect(plain?.fromName).toBe(`${BRAND} via PassBook`);
    const refused = await send(lookalike);
    expect(refused?.replyTo).toBeUndefined();
    expect(refused?.fromName).toBe('PassBook');
  });
});

describe('bundleBrandId', () => {
  it('is the shared brand, or the org when members disagree', () => {
    expect(bundleBrandId([{ brandId: 'a' }, { brandId: 'a' }])).toBe('a');
    expect(bundleBrandId([{ brandId: 'a' }, { brandId: null }])).toBeNull();
    expect(bundleBrandId([{ brandId: 'a' }, { brandId: 'b' }])).toBeNull();
    expect(bundleBrandId([])).toBeNull();
  });
});

describe('bundles', () => {
  it('refuses a bundle that mixes brands', async () => {
    const a = await kit.pass({ brandId });
    const b = await kit.pass({ brandId: otherBrandId });
    const c = await kit.pass();
    for (const ids of [
      [a.id, b.id],
      [a.id, c.id],
    ]) {
      const res = await bundleOf(ids);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe('BUNDLE_BRAND_MIXED');
    }
  });

  it('names the brand on the landing page and in the email, the org otherwise', async () => {
    const page = async (brand: string | null) => {
      const a = await kit.pass({ brandId: brand });
      const b = await kit.pass({ brandId: brand });
      const res = await bundleOf([a.id, b.id], { holderEmail: 'mia@example.com' });
      expect(res.status).toBe(201);
      const bundle = BundleSchema.parse(await res.json());
      const html = await (await get(`/b/${bundle.url?.split('/b/')[1]}`)).text();
      return { html, bundle, a };
    };
    const org = await page(null);
    const brand = await page(brandId);
    expect(org.html).not.toContain(BRAND);
    expect(brand.html).toContain(BRAND);
    const send = await post(`/bundles/${brand.bundle.id}/send-email`, {});
    expect(send.status).toBe(202);
    const row = await first<{ id: string }>(
      kit.env.DB,
      "SELECT id FROM outbox WHERE kind = 'email' AND pass_id = ? ORDER BY created_at DESC",
      [brand.a.id],
    );
    await handleEmailSend({ kind: 'email.send', outboxId: row?.id ?? '' }, jobCtxOf(kit));
    expect(kit.mailer.sent.at(-1)?.html).toContain(BRAND);
  });
});
