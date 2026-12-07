import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { key, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let templateId: string;

beforeAll(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Identify notes', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  await run(
    kit.env.DB,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.noteSuggestions', ?, 1)",
    [`org:${kit.org.id}`, JSON.stringify(['Waiver unsigned', 'Left early'])],
  );
});

const staff = (role: 'door' | 'desk') =>
  kit.scanner({
    templateIds: [templateId],
    settings: { identify: 'allowed', roleWithoutSignIn: role },
  });
const identify = (headers: Record<string, string>, code: string) =>
  kit.post(headers, '/identify', {
    idempotencyKey: key(),
    input: { code, method: 'camera' },
    clientTs: kit.clock.now(),
    via: 'scan',
  });
const addNote = (headers: Record<string, string>, passId: string, body: string) =>
  kit.post(headers, `/passes/${passId}/notes`, { body, idempotencyKey: key() });

describe('notes in Look up', () => {
  it('a Desk device sees the notes in the record and the chips in the session', async () => {
    const pass = await kit.scanPass(templateId);
    const desk = await staff('desk');
    expect((await addNote(desk.headers, pass.id, 'Prefers the side door')).status).toBe(200);
    const out = (await (await identify(desk.headers, pass.scanCode ?? '')).json()) as any;
    expect(out.record.notes).toMatchObject({
      total: 1,
      items: [{ body: 'Prefers the side door' }],
    });
    const session = (await (await kit.get(desk.headers, '/session')).json()) as any;
    expect(session.noteSuggestions).toEqual(['Waiver unsigned', 'Left early']);
  });

  it('a Door device sees no notes and no chips, and cannot add', async () => {
    const pass = await kit.scanPass(templateId);
    const desk = await staff('desk');
    await addNote(desk.headers, pass.id, 'Staff only');
    const door = await staff('door');
    const out = (await (await identify(door.headers, pass.scanCode ?? '')).json()) as any;
    expect(out.outcome).toBe('identified');
    expect(out.record.notes).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('Staff only');
    expect((await addNote(door.headers, pass.id, 'No')).status).toBe(403);
    const session = (await (await kit.get(door.headers, '/session')).json()) as any;
    expect(session.noteSuggestions).toBeUndefined();
  });
});
