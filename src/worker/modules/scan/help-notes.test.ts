import { beforeAll, describe, expect, it } from 'vitest';
import { NOTE_MAX } from '../../../shared/contracts/scan-history.ts';
import {
  body,
  call,
  claim,
  code,
  kit,
  makeHelpSession,
  type Req,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);

type Note = { id: string; body: string; side: string; inFlight: boolean };
const note = (h: Record<string, string>, id: string, text = 'Back door is locked', k = key()) =>
  call(h, id, 'notes', { body: text, idempotencyKey: k });

describe('POST /help/{id}/notes', () => {
  it('the requester adds a note and the responder reads it with the request', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const answerer = await s.device('scan');
    await s.bind(answerer, 'desk');
    const r = await raised(s.first.headers);
    const res = await note(s.first.headers, r.id);
    expect(res.status).toBe(200);
    expect(await body<Note>(res)).toMatchObject({
      body: 'Back door is locked',
      side: 'requester',
      inFlight: true,
    });
    const seen = await body<{ notes?: Note[] }>(await kit.get(answerer.headers, `/help/${r.id}`));
    expect(seen.notes?.map((n) => n.body)).toEqual(['Back door is locked']);
  });

  it('a retry with the same key returns the same note once', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const r = await raised(s.first.headers);
    const k = key();
    const a = await body<Note>(await note(s.first.headers, r.id, 'One', k));
    const b = await body<Note>(await note(s.first.headers, r.id, 'One', k));
    expect(b.id).toBe(a.id);
  });

  it('works while the request is claimed', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const answerer = await s.device('scan');
    await s.bind(answerer, 'desk');
    const r = await raised(s.first.headers);
    await claim(answerer.headers, r.id, r.version);
    expect((await note(s.first.headers, r.id)).status).toBe(200);
  });

  it('another device does not own the request', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const other = await s.device('scan');
    await s.bind(other, 'desk');
    const r = await raised(s.first.headers);
    const res = await note(other.headers, r.id);
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('HELP_NOT_YOURS');
  });

  it('a closed request takes no note', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const r = await raised(s.first.headers);
    const cancelled = await body<Req>(await call(s.first.headers, r.id, 'cancel'));
    expect(cancelled.state).toBe('cancelled');
    const res = await note(s.first.headers, r.id);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('HELP_CLOSED');
  });

  it('a note over the limit is refused', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const r = await raised(s.first.headers);
    expect((await note(s.first.headers, r.id, 'x'.repeat(NOTE_MAX + 1))).status).toBe(422);
  });

  it('a kiosk is refused at the guard', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const k = await s.device('kiosk');
    const r = await raised(k.headers, { topic: 'kiosk_help' });
    const res = await note(k.headers, r.id);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await code(res)).toBe('KIOSK_NOT_ALLOWED');
  });

  it('a customer screen and a monitor are refused', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const r = await raised(s.first.headers);
    for (const role of ['customer', 'monitor'] as const) {
      const d = await s.device(role);
      const res = await note(d.headers, r.id);
      expect(res.status, role).toBe(403);
      expect(await code(res), role).toBe('HELP_NOTE_DEVICE');
    }
  });

  it('stops at the cap', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const r = await raised(s.first.headers);
    for (let i = 0; i < 10; i++)
      expect((await note(s.first.headers, r.id, `n${i}`)).status).toBe(200);
    const res = await note(s.first.headers, r.id, 'one more');
    expect(res.status).toBe(429);
    expect(await code(res)).toBe('HELP_LIMIT');
  });
});
