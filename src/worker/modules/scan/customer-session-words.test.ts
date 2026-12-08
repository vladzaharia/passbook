// GET /scan/session shows a customer screen the session's verdict words with no client merge:
// Org, then Session, then the screen's own word, per slot.
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { scannerActor, withRole } from './actor.ts';
import { getScanner } from './repo-device.ts';
import { readScannerScope } from './repo-scope.ts';
import { bindScanningSession } from './scanning-workspace.ts';
import { buildSession } from './session.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';
import { proofedScanActor } from './test-kit.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
  const { kit } = fixtures;
  await run(
    kit.env.DB,
    'INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)',
    [
      `org:${kit.org.id}`,
      'screen.customer.verdict',
      JSON.stringify({ slots: { in: { word: 'Org in' }, hold: { word: 'Org hold' } } }),
    ],
  );
  clearSettingsCache(kit.env.DB);
});

/** The verdict words GET /scan/session serves a customer screen in a session with `words`. */
async function wordsServed(
  words: Record<string, string>,
  overrides: Parameters<SessionLiveFixtures['child']>[3] = {},
) {
  const { kit, parent, child } = fixtures;
  const session = await parent(`Words ${Math.random()}`);
  const stored = await first<{ settings: string }>(
    kit.env.DB,
    'SELECT settings FROM scanning_sessions WHERE id=?',
    [session.id],
  );
  await run(kit.env.DB, 'UPDATE scanning_sessions SET settings=? WHERE id=?', [
    JSON.stringify({
      ...JSON.parse(stored?.settings ?? '{}'),
      customer: { verdict: { words } },
    }),
    session.id,
  ]);
  const device = await child(session.id, `Visitor screen ${session.id}`, 'customer', overrides);
  const row = await getScanner(kit.env.DB, device.id);
  if (!row) throw new Error('Missing device.');
  const scope = await readScannerScope(kit.env.DB, row, row.staffId);
  const actor = withRole(scannerActor(kit.ctx, row, row.mode, 'cookie', scope), null);
  await bindScanningSession(kit.ctx, actor);
  const served = await buildSession(kit.ctx, await proofedScanActor(kit.ctx, actor));
  const slots = (served.scanner?.settings as Record<string, any>)?.display?.customer?.verdict
    ?.slots as Record<string, { word?: string }> | undefined;
  return Object.fromEntries(Object.entries(slots ?? {}).map(([slot, v]) => [slot, v.word]));
}

describe('session verdict words in GET /scan/session', () => {
  it('merge Org, then Session: the session wins per slot, the org fills the rest', async () => {
    expect(await wordsServed({ in: 'Session in', out: 'Session out' })).toEqual({
      in: 'Session in',
      out: 'Session out',
      hold: 'Org hold',
    });
  });

  it("the screen's own word beats the session's", async () => {
    const served = await wordsServed(
      { in: 'Session in', out: 'Session out' },
      { display: { customer: { verdict: { slots: { out: { word: 'Own out' } } } } } },
    );
    // A screen that sets its own verdict replaces the org's whole key; the session still fills its empty slots.
    expect(served).toEqual({ in: 'Session in', out: 'Own out' });
  });

  it('a session with no words leaves the org default', async () => {
    expect(await wordsServed({})).toEqual({ in: 'Org in', hold: 'Org hold' });
  });
});
