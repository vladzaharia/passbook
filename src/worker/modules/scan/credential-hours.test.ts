import { expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { recordScopeUntil, recordSessionAcceptsAt } from './credential-permissions.ts';
import { credentialFixture } from './credential-roster-test-fixtures.ts';
import { bindScanningSession } from './scanning-workspace.ts';

it('clips compact authority at closing and checks the capture time on a later upload', async () => {
  const { actor, ctx, pass } = await credentialFixture(await keysetFixture());
  const { DB: db } = ctx.env;
  const session = ctx.ids.id();
  const scanner = actor.actor.id;
  const now = Date.UTC(2026, 10, 18, 9);
  const closes = now + 60_000;
  await run(
    db,
    `INSERT INTO scanning_sessions
      (id,org_id,mode,name,status,accepts,settings,time_zone,hours,hold,created_at,updated_at)
      SELECT ?,org_id,mode,name,'active',?,settings,'UTC',?,?,created_at,updated_at
      FROM scanners WHERE id=?`,
    [
      session,
      JSON.stringify({ templateIds: [pass.templateId] }),
      JSON.stringify({ wed: ['10:00-12:00'] }),
      JSON.stringify({ state: 'open', until: closes }),
      scanner,
    ],
  );
  await run(
    db,
    `INSERT INTO scanning_devices
      (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
      SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [session, scanner],
  );
  await bindScanningSession(ctx, actor);
  expect(recordScopeUntil(actor, now)).toBe(closes);
  expect(recordScopeUntil(actor, closes)).toBe(closes);
  expect(await recordSessionAcceptsAt(ctx, actor, closes - 1)).toBe(true);
  expect(await recordSessionAcceptsAt(ctx, actor, closes)).toBe(false);
});
