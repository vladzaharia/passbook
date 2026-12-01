import { beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { LOCK_MS, LOOKUPS_PER_WINDOW } from './device-lock.ts';
import { HANDLE_TTL_MS } from './handles.ts';

let kit: ScanKit;
let templateId: string;
let kiosk: Record<string, string>;
let kioskId: string;

const lookup = (body: unknown, headers = kiosk) => kit.post(headers, '/kiosk/lookup', body);
const confirm = (handles: string[], headers = kiosk) =>
  kit.post(headers, '/kiosk/confirm', { handles }, undefined);
const byEmail = (value: string, extra: object = {}) => ({ kind: 'email', value, ...extra });
const miss = () => lookup(byEmail('nobody@example.com'));

async function newKiosk(options: Parameters<ScanKit['scanner']>[0] = {}) {
  const k = await kit.scanner({ deviceRole: 'kiosk', ...options });
  return k;
}

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  const k = await newKiosk();
  kiosk = k.headers;
  kioskId = k.id;
});

async function guest(input: Record<string, unknown>, email = 'anna@example.com') {
  return kit.scanPass(templateId, input, { holderEmail: email });
}

describe('find me', () => {
  it('matches an email exactly and answers masked rows', async () => {
    const pass = await guest({ firstName: 'Anna' });
    const res = await lookup(byEmail(' Anna@Example.com '));
    expect(res.status).toBe(200);
    const view = (await res.json()) as {
      screen: string;
      rows: { handle: string; firstName: string; serialTail: string }[];
    };
    expect(view.screen).toBe('choose');
    expect(view.rows).toHaveLength(1);
    expect(Object.keys(view.rows[0] ?? {}).sort()).toEqual(['firstName', 'handle', 'serialTail']);
    expect(JSON.stringify(view)).not.toContain(pass.id);
    expect(JSON.stringify(view)).not.toContain('example.com');
  });

  it('matches last name plus phone tail and refuses a near miss', async () => {
    await guest({ firstName: 'Anna', lastName: 'Popescu', phone: '+1 (206) 555-0142' });
    const hit = (await (await lookup({ kind: 'name_phone', value: 'popescu 0142' })).json()) as {
      screen: string;
    };
    expect(hit.screen).toBe('choose');
    const near = (await (await lookup({ kind: 'name_phone', value: 'popesc 0142' })).json()) as {
      screen: string;
    };
    expect(near).toEqual({ screen: 'see_desk' });
    const partial = (await (await lookup(byEmail('anna@example'))).json()) as { screen: string };
    expect(partial).toEqual({ screen: 'see_desk' });
  });

  it('refuses a non-kiosk device', async () => {
    await guest({});
    const door = await kit.scanner({ deviceRole: 'scan' });
    const res = await lookup(byEmail('anna@example.com'), door.headers);
    expect(res.status).toBe(403);
  });

  it('does not find a pass of another org or mode', async () => {
    await guest({});
    const other = await kit.scanner({ mode: 'test', deviceRole: 'kiosk' });
    const view = await (await lookup(byEmail('anna@example.com'), other.headers)).json();
    expect(view).toEqual({ screen: 'see_desk' });
    await run(kit.env.DB, "UPDATE scan_kiosk_lookup_keys SET org_id = 'someone-else'", []).catch(
      () => undefined,
    );
  });
});

describe('handles', () => {
  async function chooseHandle(headers = kiosk) {
    const view = (await (await lookup(byEmail('anna@example.com'), headers)).json()) as {
      rows: { handle: string }[];
    };
    return view.rows[0]?.handle ?? '';
  }

  it('is single use', async () => {
    await guest({ firstName: 'Anna' });
    const handle = await chooseHandle();
    expect(handle).not.toBe('');
    const first = (await (await confirm([handle])).json()) as { screen: string };
    expect(['welcome', 'partial', 'see_desk']).toContain(first.screen);
    const second = await (await confirm([handle])).json();
    expect(second).toEqual({ screen: 'see_desk' });
  });

  it('is bound to its device', async () => {
    await guest({});
    const handle = await chooseHandle();
    const other = await newKiosk();
    expect(await (await confirm([handle], other.headers)).json()).toEqual({ screen: 'see_desk' });
  });

  it('lapses after 60 seconds and is stored only as a hash', async () => {
    await guest({});
    const handle = await chooseHandle();
    const row = await first<{ token_hash: string }>(
      kit.env.DB,
      'SELECT token_hash FROM scan_kiosk_handles WHERE scanner_id = ?',
      [kioskId],
    );
    expect(row?.token_hash).not.toBe(handle);
    kit.clock.advance(HANDLE_TTL_MS + 1);
    expect(await (await confirm([handle])).json()).toEqual({ screen: 'see_desk' });
  });

  it('does not take a handle another mode issued', async () => {
    await guest({});
    const handle = await chooseHandle();
    const test = await kit.scanner({ mode: 'test', deviceRole: 'kiosk' });
    expect(await (await confirm([handle], test.headers)).json()).toEqual({ screen: 'see_desk' });
  });

  it('refuses confirm from a non-kiosk device', async () => {
    const door = await kit.scanner({ deviceRole: 'scan' });
    expect((await confirm(['x'], door.headers)).status).toBe(403);
  });
});

describe('limits', () => {
  it('locks for 60 s after 3 misses, then opens', async () => {
    for (let i = 0; i < 3; i++) expect(await (await miss()).json()).toEqual({ screen: 'see_desk' });
    expect(await (await miss()).json()).toEqual({ screen: 'locked' });
    kit.clock.advance(LOCK_MS + 1);
    expect(await (await miss()).json()).toEqual({ screen: 'see_desk' });
  });

  it('answers 429 past 60 lookups in 10 minutes', async () => {
    await guest({});
    // Hits never lock; a lookup is a lookup.
    let last = 200;
    for (let i = 0; i <= LOOKUPS_PER_WINDOW; i++)
      last = (await lookup(byEmail('anna@example.com'))).status;
    expect(last).toBe(429);
  });

  it('answers 429 past the org hourly budget', async () => {
    await guest({});
    await run(
      kit.env.DB,
      `INSERT INTO settings (org_id, key, value, updated_at) VALUES (?, 'scan.lookupsPerHour', '2', 0)`,
      [kit.org.id],
    ).catch(() => undefined);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await lookup(byEmail('anna@example.com'))).status);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('staff lookup', () => {
  it('needs a staff session', async () => {
    await guest({});
    const res = await kit.post(kiosk, '/kiosk/staff/lookup', { q: 'Anna' });
    expect(res.status).toBe(403);
  });
});
