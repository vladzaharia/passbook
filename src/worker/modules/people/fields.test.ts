import { beforeAll, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { PersonalProfileSchema } from '../../../shared/contracts/person-profile.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { profileAccess } from './access.ts';
import { currentHeads } from './profile-outputs.ts';
import { profileHttp } from './profile-test-fixtures.ts';

let ctx: ServiceContext;
beforeAll(async () => {
  ctx = createServiceContext(await makeEnv(), { clock: new ManualClock(TEST_NOW) });
});
type Owner = Awaited<ReturnType<typeof profileHttp>>;
const read = async (f: Owner) => PersonalProfileSchema.parse(await (await f.get()).json());

describe('Typed personal details', () => {
  it('saves several encrypted typed slots as one edit, preserving mononyms and the chosen address', async () => {
    const f = await profileHttp(ctx);
    const address = {
      line1: '1 Example Way',
      city: 'Seattle',
      region: 'WA',
      postalCode: '98101',
      country: 'US',
    };
    const fields = { fullName: '林', address, mailingAddress: { ...address, city: 'Tacoma' } };
    const initial = await read(f);
    expect((await f.patch(fields, initial.etag, 'all')).status).toBe(200);
    const result = await read(f);
    expect(result.fields).toMatchObject(fields);
    expect(result.fields.preferredName).toBeNull();
    const changes = await first<{ total: number }>(
      ctx.env.DB,
      'SELECT COUNT(DISTINCT v.revision) AS total FROM person_field_versions v JOIN people p ON p.id=v.person_id WHERE p.user_id=?',
      [f.owner.id],
    );
    expect(changes?.total).toBe(1);
    expect((await f.patch({ address: null }, result.etag, 'drop')).status).toBe(200);
    expect((await read(f)).fields).toMatchObject({
      address: null,
      mailingAddress: { city: 'Tacoma' },
    });
  });
  it('accepts one first date, even across a race, removal, re-add and retry', async () => {
    const f = await profileHttp(ctx);
    const { etag } = await read(f);
    const dates = ['2000-02-29', '1998-11-21'];
    const changes = await Promise.all(
      dates.map((birthDate, i) => f.patch({ birthDate }, etag, `first-${i}`)),
    );
    expect(changes.filter((r) => r.ok)).toHaveLength(1);
    const i = changes.findIndex((r) => r.ok);
    const current = await read(f);
    expect(current.fields.birthDate).toBe(dates[i]);
    expect(current.verification).toMatchObject({
      birthDateLocked: true,
      birthDateSource: 'self',
      verifiedUntil: null,
    });
    expect((await f.patch({ birthDate: dates[i] }, etag, `first-${i}`)).status).toBe(200);
    expect((await f.patch({ birthDate: '2005-12-12' }, current.etag, 'change')).status).toBe(409);
    expect((await f.patch({ birthDate: null }, current.etag, 'erase')).status).toBe(200);
    const cleared = await read(f);
    expect(cleared.fields.birthDate).toBeNull();
    expect(cleared.verification.birthDateLocked).toBe(true);
    expect((await f.patch({ birthDate: dates[i] }, cleared.etag, 'again')).status).toBe(409);
    await expect(
      run(
        ctx.env.DB,
        'DELETE FROM person_birth_locks WHERE person_id=(SELECT id FROM people WHERE user_id=?)',
        [f.owner.id],
      ),
    ).rejects.toThrow();
  });
  it('rejects impossible and future dates, invalid addresses, forged attestations and an empty patch', async () => {
    const f = await profileHttp(ctx);
    const { etag } = await read(f);
    for (const bad of [
      { birthDate: '2023-02-29' },
      { birthDate: '9999-01-01' },
      { birthDate: '11/01/02' },
      { address: { name: 'Someone' } },
      { verifiedUntil: 1234 },
      {},
    ]) {
      expect((await f.patch(bad, etag, 'invalid')).status).toBe(
        bad.birthDate === '9999-01-01' ? 400 : 422,
      );
    }
    expect((await read(f)).etag).toBe(etag);
  });
  it('requires explicit selection and proof of a current email endpoint, and suppresses it after unlink', async () => {
    const f = await profileHttp(ctx);
    const email = `chosen-${ctx.ids.id()}@example.test`;
    const initial = await read(f);
    expect((await f.patch({ email }, initial.etag, 'bad')).status).toBe(400);
    await run(
      ctx.env.DB,
      "INSERT INTO user_emails (email,user_id,verified_at,verified_via) VALUES (?,?,?,'magic_link')",
      [email, f.owner.id, TEST_NOW],
    );
    const view = await read(f);
    expect(view.fields.email).toBeNull();
    expect(view.verification.emailChoices).toContain(email);
    expect((await f.patch({ email }, view.etag, 'select')).status).toBe(200);
    expect((await read(f)).fields.email).toBe(email);
    const available = async () => {
      const account = await profileAccess(ctx, f.principal);
      return currentHeads(ctx, { ...account, profileRevision: account.revision }, ['email'], []);
    };
    const meta = await available();
    expect(meta).toMatchObject([{ assurance: 'endpoint', field: 'email' }]);
    expect(JSON.stringify(meta)).not.toContain(email);
    await run(ctx.env.DB, 'DELETE FROM user_emails WHERE user_id=? AND email=?', [
      f.owner.id,
      email,
    ]);
    expect((await read(f)).fields.email).toBeNull();
    expect(await available()).toEqual([]);
    await run(
      ctx.env.DB,
      "INSERT INTO user_emails (email,user_id,verified_at,verified_via) VALUES (?,?,?,'magic_link')",
      [email, f.owner.id, TEST_NOW],
    );
    expect((await read(f)).fields.email).toBeNull();
    expect(await available()).toEqual([]);
  });
});
