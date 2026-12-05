import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { PublicStatusSchema } from '../../../shared/contracts/status.ts';
import { STATUS_SLOT } from '../../../web/developers/pages/status.tsx';
import { run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { seedNote } from './incident-test-fixtures.ts';
import { clearPublicStatusMemo, publicStatus } from './public.ts';
import { statusHtml } from './public-page.tsx';
import { clearStatusCache } from './service.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const fresh = () => {
  clearStatusCache(rk.kit.env.DB);
  clearPublicStatusMemo(rk.kit.env.DB);
  return publicStatus(rk.kit.ctx);
};

describe('the public status', () => {
  it('is four components (six with wallet credentials) in three states and incident notes, and nothing else', async () => {
    const status = PublicStatusSchema.parse(await fresh());
    expect(status.components.map((c) => c.id)).toEqual(['api', 'apple_push', 'email', 'webhooks']);
    // Google and Samsung are listed only once a platform credential exists.
    for (const c of status.components)
      expect(Object.keys(c).sort()).toEqual(['id', 'label', 'state']);
    expect(Object.keys(status).sort()).toEqual(['checkedAt', 'components', 'incidents', 'overall']);
  });

  it('leaks nothing of an organization, a user, a connection or a credential', async () => {
    const org = await makeOrg(rk.kit.fx, { slug: 'acme-secret-org' });
    const user = await makeUser(rk.kit.fx);
    // A failing org credential and a bad connection are the cases the admin status lists by org.
    await seedNote(rk.kit.env.DB, {
      id: 'i1',
      title: 'Delays',
      body: 'Push is slow.',
      component: 'apple_push',
      impact: 'degraded',
      startedAt: rk.kit.clock.now(),
    });
    const json = JSON.stringify(await fresh());
    const html = await statusHtml(rk.kit.ctx, `<main>${STATUS_SLOT}</main>`);
    for (const text of [json, html]) {
      for (const secret of [
        org.id,
        'acme-secret-org',
        user.id,
        'wallet-credential',
        'connection:',
        'orgId',
        'database',
        'D1',
        'R2',
        'Polaris',
        'queue',
        'backlog',
      ])
        expect(text, secret).not.toContain(secret);
    }
    expect(json).toContain('Push is slow.');
    expect(html).toContain('Delays');
    expect(html).toContain('Apple push');
    expect(html).not.toContain(STATUS_SLOT);
  });

  it('shows open and recently resolved incidents, and lets an open outage set the overall state', async () => {
    const now = rk.kit.clock.now();
    await run(rk.kit.env.DB, 'DELETE FROM status_incidents');
    const add = (id: string, impact: string, startedAt: number, resolvedAt: number | null) =>
      seedNote(rk.kit.env.DB, { id, impact, startedAt, resolvedAt });
    await add('open-outage', 'outage', now - 1000, null);
    await add('resolved-recent', 'degraded', now - 3 * 86_400_000, now - 2 * 86_400_000);
    await add('resolved-old', 'degraded', now - 30 * 86_400_000, now - 29 * 86_400_000);
    const status = await fresh();
    expect(status.incidents.map((i) => i.id)).toEqual(['open-outage', 'resolved-recent']);
    expect(status.overall).toBe('outage');
  });

  it('lists an open note older than many newer resolved ones', async () => {
    const now = rk.kit.clock.now();
    await run(rk.kit.env.DB, 'DELETE FROM status_incidents');
    await seedNote(rk.kit.env.DB, { id: 'old-open', startedAt: now - 5 * 86_400_000 });
    for (let i = 0; i < 25; i++)
      await seedNote(rk.kit.env.DB, { id: `r${i}`, startedAt: now - 1000 - i, resolvedAt: now });
    const status = await fresh();
    expect(status.incidents[0]?.id).toBe('old-open');
    expect(status.incidents).toHaveLength(20);
  });

  it('keeps `$` replacement patterns in a note literal', async () => {
    const now = rk.kit.clock.now();
    await run(rk.kit.env.DB, 'DELETE FROM status_incidents');
    const note = "Fees in $` and $' and $& and $$ apply.";
    await seedNote(rk.kit.env.DB, { id: 'dollar', title: 't', body: note, startedAt: now - 1000 });
    clearPublicStatusMemo(rk.kit.env.DB);
    const html = await statusHtml(
      rk.kit.ctx,
      `<head><title>Shell</title></head><main>${STATUS_SLOT}</main>`,
    );
    // React escapes the quote; the dollar sequences must come through as typed.
    expect(html).toContain('Fees in $` and $&#x27; and $&amp; and $$ apply.');
    expect(html.match(/<head>/g)).toHaveLength(1);
  });

  it('answers a failed read with a one-line page, not an error', async () => {
    const broken = {
      ...rk.kit.ctx,
      env: { ...rk.kit.env, DB: undefined },
    } as unknown as typeof rk.kit.ctx;
    const html = await statusHtml(broken, `<main>${STATUS_SLOT}</main>`);
    expect(html).toContain('unavailable');
  });
});

describe('the public status and targeted notes', () => {
  it('shows platform-wide notes only: a targeted, withdrawn or reserved note never appears, in any output', async () => {
    const db = rk.kit.env.DB;
    await run(db, 'DELETE FROM status_incidents');
    const org = await makeOrg(rk.kit.fx, { name: 'Hidden Target Gym', slug: 'hidden-target-gym' });
    const at = rk.kit.clock.now();
    await seedNote(db, { id: 'wide', title: 'Wide note', body: 'Wide body.', startedAt: at });
    await seedNote(db, {
      id: 'targeted',
      title: 'Targeted title',
      body: 'Targeted body.',
      component: 'api',
      impact: 'outage',
      audience: 'orgs',
      orgIds: [org.id],
      startedAt: at,
    });
    await seedNote(db, {
      id: 'gone',
      title: 'Withdrawn title',
      body: 'Withdrawn body.',
      startedAt: at,
      withdrawnAt: at + 1,
    });
    await seedNote(db, {
      id: 'planned',
      title: 'Plans title',
      body: 'Plans body.',
      audience: 'plans',
      startedAt: at,
    });
    const status = PublicStatusSchema.parse(await fresh());
    expect(status.incidents.map((i) => i.id)).toEqual(['wide']);
    const html = await statusHtml(rk.kit.ctx, `<main>${STATUS_SLOT}</main>`);
    for (const text of [JSON.stringify(status), html]) {
      for (const hidden of [
        'Targeted title',
        'Targeted body',
        'Withdrawn',
        'Plans title',
        'Plans body',
        org.id,
        'Hidden Target Gym',
        'hidden-target-gym',
      ])
        expect(text).not.toContain(hidden);
      for (const field of ['audience', 'orgIds', 'orgs', 'withdrawnAt', 'createdBy'])
        expect(text).not.toContain(`"${field}"`);
    }
    // A targeted outage does not move the platform-wide state.
    expect(status.overall).toBe('operational');
    expect(status.components.find((c) => c.id === 'api')?.state).toBe('operational');
    await run(db, 'DELETE FROM status_incidents');
  });

  it('never renders a targeted note, even one with several updates, beside a platform-wide one', async () => {
    const db = rk.kit.env.DB;
    await run(db, 'DELETE FROM status_incidents');
    const org = await makeOrg(rk.kit.fx, { name: 'Quiet Venue', slug: 'quiet-venue' });
    const at = rk.kit.clock.now();
    await seedNote(db, {
      id: 'pub',
      title: 'Public one',
      body: 'Public body.',
      startedAt: at - 5000,
    });
    await seedNote(db, {
      id: 'tgt',
      title: 'Aimed at one org',
      body: 'Aimed body.',
      audience: 'orgs',
      orgIds: [org.id],
      startedAt: at - 4000,
      resolvedAt: at - 1000,
    });
    clearPublicStatusMemo(db);
    const html = await statusHtml(rk.kit.ctx, `<main>${STATUS_SLOT}</main>`);
    expect(html).toContain('Public one');
    for (const hidden of ['Aimed at one org', 'Aimed body', 'Quiet Venue', org.id])
      expect(html).not.toContain(hidden);
    expect(html).not.toContain('<script');
    await run(db, 'DELETE FROM status_incidents');
  });
});
