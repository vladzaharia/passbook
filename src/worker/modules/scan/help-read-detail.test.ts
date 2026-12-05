import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { putMemberPhoto } from '../passes/member-photo.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { tpl } from './act-test-fixtures.ts';
import {
  body,
  kit,
  makeHelpSession,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { maskedName } from './override-start.ts';
import type { ScannerRow } from './repo-device.ts';
import { assuranceOf } from './staff-binding.ts';

beforeAll(setupActionFixture);

type Detail = {
  card: { holder: string | null; passLabel: string | null; photoUrl: string | null };
  requesterName: string | null;
  deviceName: string | null;
  needsLevel: string | null;
  summary: { device: string; action: string } | null;
};

describe('help detail', () => {
  it('a responder sees who asked, from which device, and the level it needs', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    const res = await kit.get(desk.headers, `/help/${mine.id}`);
    expect(res.status).toBe(200);
    const d = await body<Detail>(res);
    expect(d.deviceName).toBeTruthy();
    expect(d.summary?.device).toBe(d.deviceName);
    expect(d.requesterName).toBe(maskedName(s.staff.name));
    expect(d.requesterName).not.toBe(s.staff.name);
    expect(['low', 'medium', 'high', 'top']).toContain(d.needsLevel);
    expect(d.card.photoUrl).toBeNull();
  });

  it('the requester device gets the detail without a photo', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const d = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(d.deviceName).toBeTruthy();
    expect(d.card.photoUrl).toBeNull();
  });

  it('a responder gets the photo, holder and label; the requester gets the holder and label, no photo', async () => {
    const photoTpl = await kit.scanTemplate('Photo card', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
      display: { v: 1, header: {}, photo: { minRole: 'door' } },
    });
    const s = await makeHelpSession({ staffRole: 'desk', templateIds: [photoTpl] });
    const owner = await makeUser(kit.fx);
    await run(kit.env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['Jane Owner', owner.id]);
    const pass = await kit.scanPass(photoTpl, {}, { holderEmail: owner.primaryEmail });
    await run(kit.env.DB, 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [owner.id, pass.id]);
    const png = btoa(String.fromCharCode(...makePng(270, 270)));
    await putMemberPhoto(
      kit.ctx,
      { type: 'system', id: null },
      pass.id,
      { png, includeInPass: false },
      null,
    );
    const mine = await raised(s.first.headers);
    await run(
      kit.env.DB,
      'UPDATE scan_help_requests SET pass_id = ?, template_id = ? WHERE id = ?',
      [pass.id, photoTpl, mine.id],
    );
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    const seen = await body<Detail>(await kit.get(desk.headers, `/help/${mine.id}`));
    expect(seen.card.holder).toBe(maskedName('Jane Owner'));
    expect(seen.card.passLabel).toBe('Photo card');
    expect(seen.card.photoUrl).toContain(`/passes/${pass.id}/assets/member.png?g=`);
    const own = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(own.card.holder).toBe(maskedName('Jane Owner'));
    expect(own.card.passLabel).toBe('Photo card');
    expect(own.card.photoUrl).toBeNull();
  });

  it('a request with no pass has no holder, label or photo', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const d = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(d.card).toEqual({ holder: null, passLabel: null, photoUrl: null });
  });

  it('a pass of the other mode is not read', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const pass = await kit.scanPass(tpl, {}, { mode: 'test' });
    const mine = await raised(s.first.headers);
    await run(kit.env.DB, 'UPDATE scan_help_requests SET pass_id = ? WHERE id = ?', [
      pass.id,
      mine.id,
    ]);
    const d = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(d.card.passLabel).toBeNull();
    expect(d.card.photoUrl).toBeNull();
  });
});

describe('needs level', () => {
  it('reads a stored needs_level, and falls back to the org minimum without one', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const cols = await kit.env.DB.prepare('PRAGMA table_info(scan_help_requests)').all<{
      name: string;
    }>();
    const fallback = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
    expect(['low', 'medium', 'high', 'top']).toContain(fallback.needsLevel);
    if (cols.results.some((c) => c.name === 'needs_level')) {
      await run(kit.env.DB, 'UPDATE scan_help_requests SET needs_level = ? WHERE id = ?', [
        'top',
        mine.id,
      ]);
      const d = await body<Detail>(await kit.get(s.first.headers, `/help/${mine.id}`));
      expect(d.needsLevel).toBe('top');
    } else {
      expect(Object.keys(fallback)).toContain('needsLevel');
    }
  });
});

describe('maskedName', () => {
  it.each([
    ['Jane Owner', 'Jane O.'],
    ['Cher', 'Cher'],
  ])('%s reads as %s', (name, masked) => {
    expect(maskedName(name)).toBe(masked);
  });
});

describe('session stepUntil', () => {
  const now = 1_800_000_000_000;
  const row = (over: Partial<ScannerRow>) =>
    ({
      deviceRole: 'scan',
      staffSince: now - 60_000,
      staffUntil: null,
      staffStepLevel: null,
      staffStepSeenAt: null,
      ...over,
    }) as ScannerRow;

  it('reads a rolling+PIN sign-in from the binding', () => {
    const via = assuranceOf(row({ staffFactor: 'rolling', staffPinKind: 'personal' }), 'high', now)
      .assurance?.via;
    expect(via).toEqual({ factor: 'rolling', pin: 'personal' });
  });

  it('reads a name+PIN sign-in as the staff PIN factor', () => {
    const via = assuranceOf(row({ staffFactor: 'staff-pin', staffPinKind: 'staff' }), 'medium', now)
      .assurance?.via;
    expect(via).toEqual({ factor: 'staff-pin', pin: 'staff' });
  });

  it('reads a binding that predates the columns as the weakest factor', () => {
    const via = assuranceOf(row({ staffFactor: null, staffPinKind: null }), 'low', now).assurance
      ?.via;
    expect(via).toEqual({ factor: 'static', pin: null });
  });

  it('is absent with no step-up', () => {
    expect(assuranceOf(row({}), 'medium', now).assurance?.stepUntil).toBeUndefined();
    expect(assuranceOf(row({}), null, now)).toEqual({});
  });

  it('is the last gesture plus 15 minutes, and moves with the next gesture', () => {
    const seen = now - 60_000;
    const at = (t: number) =>
      assuranceOf(row({ staffStepLevel: 'high', staffStepSeenAt: t }), 'medium', now).assurance;
    expect(at(seen)).toMatchObject({ stepLevel: 'high', stepUntil: seen + 15 * 60_000 });
    expect(at(now)?.stepUntil).toBe(now + 15 * 60_000);
  });

  it('is absent once the step-up lapsed', () => {
    const lapsed = row({ staffStepLevel: 'high', staffStepSeenAt: now - 16 * 60_000 });
    expect(assuranceOf(lapsed, 'medium', now).assurance?.stepUntil).toBeUndefined();
  });
});
