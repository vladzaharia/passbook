import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { PracticeRound } from '../../../shared/contracts/scan-practice.ts';
import { all, run } from '../../platform/db.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);
const DAY = 86_400_000;
let seq = 0;

beforeEach(async () => {
  const { kit } = fixture;
  kit.clock.advance(DAY);
  await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE org_id = ?', [
    kit.clock.now(),
    kit.org.id,
  ]);
  await run(kit.env.DB, "DELETE FROM counters WHERE key LIKE 'scan:pinonly:%'");
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.pinOnly'");
});

/** A Staff device placed in a fresh session with the given setting and layout. */
async function placed(over: {
  require: 'off' | 'offer' | 'required';
  surface?: string;
  mode?: 'live' | 'test';
  deviceRole?: string;
}) {
  const { kit, deskTemplate } = fixture;
  const mode = over.mode ?? 'live';
  const scanner = await kit.scanner({
    templateIds: [deskTemplate],
    settings: { staffSignIn: true },
    mode,
  } as Parameters<typeof kit.scanner>[0]);
  const sid = `req-${seq++}-${scanner.id}`;
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id, org_id, mode, name, status, accepts, settings, time_zone, require_practice, created_at, updated_at)
     VALUES (?, ?, ?, 'S', 'active', ?, ?, 'UTC', ?, 1, 1)`,
    [
      sid,
      kit.org.id,
      mode,
      JSON.stringify({ templateIds: [deskTemplate], eventIds: [] }),
      JSON.stringify({ ...DEFAULT_SETTINGS, staffSignIn: true }),
      over.require,
    ],
  );
  await run(kit.env.DB, 'DELETE FROM scanning_devices WHERE scanner_id = ?', [scanner.id]);
  await run(
    kit.env.DB,
    'INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, surface) VALUES (?, ?, ?, ?, ?)',
    [scanner.id, sid, kit.org.id, mode, over.surface ?? 'phone'],
  );
  if (over.deviceRole)
    await run(kit.env.DB, 'UPDATE scanners SET device_role = ? WHERE id = ?', [
      over.deviceRole,
      scanner.id,
    ]);
  return scanner;
}

async function practise(staffId: string, round: PracticeRound) {
  const { kit } = fixture;
  await run(
    kit.env.DB,
    `INSERT INTO scan_training_progress (staff_id, round, state, run, current_step, chapter, steps_done, kit_edition, practised_at, updated_at, version)
     VALUES (?, ?, 'practised', 'round', NULL, NULL, '[]', 1, ?, ?, 0)`,
    [staffId, round, kit.clock.now(), kit.clock.now()],
  );
}

const person = (role: ScanRole, pin = '482913') =>
  makeScanStaff(fixture.kit.fx, { orgId: fixture.kit.org.id, role, pin });

const refusals = () =>
  all<{ actor_id: string; target_id: string; detail: string | null }>(
    fixture.kit.env.DB,
    "SELECT actor_id, target_id, detail FROM audit_log WHERE action = 'scanner.sign_in_practice_refused'",
  );

describe('Require practice', () => {
  it('refuses a Live sign-in until the layout round is practised, then lets the person in', async () => {
    const { signIn, problem, session } = fixture;
    const who = await person('door');
    const scanner = await placed({ require: 'required' });
    await problem(await signIn(scanner.headers, who), 403, 'PRACTICE_REQUIRED', who.pin);
    expect((await refusals()).filter((r) => r.actor_id === scanner.id)).toEqual([
      { actor_id: scanner.id, target_id: who.id, detail: JSON.stringify({ round: 'scanner' }) },
    ]);
    await practise(who.id, 'scanner');
    expect((await session(await signIn(scanner.headers, who), who.pin)).staff?.id).toBe(who.id);
  });

  it('asks for the round of the layout: the Operator desk wants the Desk round', async () => {
    const { signIn, problem, session } = fixture;
    const who = await person('manager', '135790');
    const scanner = await placed({ require: 'required', surface: 'operator' });
    await practise(who.id, 'scanner');
    await problem(await signIn(scanner.headers, who), 403, 'PRACTICE_REQUIRED', who.pin);
    await practise(who.id, 'desk');
    expect((await session(await signIn(scanner.headers, who), who.pin)).staff?.id).toBe(who.id);
  });

  it.each(['off', 'offer'] as const)(
    'lets an unpractised person in when the setting is %s',
    async (require) => {
      const { signIn, session } = fixture;
      const who = await person('door');
      const scanner = await placed({ require });
      expect((await session(await signIn(scanner.headers, who), who.pin)).staff?.id).toBe(who.id);
    },
  );

  it('never applies to a Test device', async () => {
    const { signIn, session } = fixture;
    const who = await person('door');
    const scanner = await placed({ require: 'required', mode: 'test' });
    expect((await session(await signIn(scanner.headers, who), who.pin)).staff?.id).toBe(who.id);
    expect((await refusals()).filter((r) => r.actor_id === scanner.id)).toEqual([]);
  });
});
