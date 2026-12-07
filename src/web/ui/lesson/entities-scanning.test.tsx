import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '../../lib/mode.ts';
import { adapter as scanCheckIn } from './entities/scan-check-in.ts';
import { adapter as sessionStatus } from './entities/session-status.ts';
import { beginLesson, setLessonStart } from './start-stamp.ts';

const scope = { orgId: 'o1' };
let qc: QueryClient;

const scan = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'check_in',
  outcome: 'ok',
  passId: 'p1',
  at: 9000,
  undoneAt: null,
  actor: { type: 'user', id: 'u1' },
  ...over,
});

/** A row as the API sends it, so the adapter's own fetch parses it. */
const apiScan = (id: string) => ({
  ...scan(id),
  reason: null,
  actionId: null,
  actionLabel: null,
  direction: null,
  passTitle: null,
  templateId: null,
  templateName: null,
  eventId: null,
  eventName: null,
  scannerId: null,
  scannerName: null,
  staffId: null,
  staffName: null,
  approvedBy: null,
  method: 'manual',
  amount: null,
  before: null,
  after: null,
  passVersion: null,
  override: false,
  offline: false,
  undoneBy: null,
  undoes: null,
});

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['session'], { authenticated: true, user: { id: 'u1' } });
  setLessonStart(5000);
  setMode('test');
});
afterEach(() => {
  resetModeForTests();
  setLessonStart(0);
  vi.unstubAllGlobals();
});

describe('session-status adapter', () => {
  it('reads the cached session lists', () => {
    qc.setQueryData(['admin', 'scanning', 'sessions', 'list', 'o1', true], {
      pages: [{ items: [{ id: 's1', orgId: 'o1', status: 'paused', updatedAt: 9000 }] }],
    });
    expect(sessionStatus.read(qc, scope).map((r) => r.status)).toEqual(['paused']);
  });

  it('leaves out a pause from before the lesson started', () => {
    qc.setQueryData(['admin', 'scanning', 'sessions', 'list', 'o1', true], {
      pages: [
        {
          items: [
            { id: 's1', orgId: 'o1', status: 'paused', updatedAt: 1000 },
            { id: 's2', orgId: 'o1', status: 'paused', updatedAt: 9000 },
          ],
        },
      ],
    });
    expect(sessionStatus.read(qc, scope).map((r) => r.id)).toEqual(['s2']);
  });

  it('leaves out an active session last changed before the lesson started', () => {
    qc.setQueryData(['admin', 'scanning', 'sessions', 'list', 'o1', true], {
      pages: [
        {
          items: [
            { id: 's1', orgId: 'o1', status: 'active', updatedAt: 1000 },
            { id: 's2', orgId: 'o1', status: 'active', updatedAt: 9000 },
          ],
        },
      ],
    });
    expect(sessionStatus.read(qc, scope).map((r) => r.id)).toEqual(['s2']);
  });
});

describe('a resume with no saved stamp', () => {
  it('ignores a Pause and a check-in from before the resume', () => {
    localStorage.clear();
    const now = Date.now();
    beginLesson('no-stamp-lesson', true, now);
    qc.setQueryData(['admin', 'scanning', 'sessions', 'list', 'o1', true], {
      pages: [
        {
          items: [
            { id: 's1', orgId: 'o1', status: 'paused', updatedAt: now - 3_600_000 },
            { id: 's2', orgId: 'o1', status: 'paused', updatedAt: now },
          ],
        },
      ],
    });
    expect(sessionStatus.read(qc, scope).map((r) => r.id)).toEqual(['s2']);
    qc.setQueryData(['lesson', 'entity', 'scan-check-in', 'o1'], {
      items: [scan('old', { at: now - 3_600_000 }), scan('new', { at: now })],
    });
    expect(scanCheckIn.read(qc, scope).map((r) => r.id)).toEqual(['new']);
  });
});

describe('scan-check-in adapter', () => {
  const key = ['lesson', 'entity', 'scan-check-in', 'o1'];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('counts only the signed-in person, as a check-in, after the start, not undone', () => {
    qc.setQueryData(key, {
      items: [
        scan('mine'),
        scan('undo', { kind: 'undo' }),
        scan('undone', { undoneAt: 9100 }),
        scan('early', { at: 1000 }),
        scan('scanner', { actor: { type: 'scanner', id: 'u1' } }),
        scan('other', { actor: { type: 'user', id: 'u2' } }),
        scan('denied', { outcome: 'denied' }),
      ],
    });
    expect(scanCheckIn.read(qc, scope).map((r) => r.id)).toEqual(['mine']);
  });

  it('counts nothing in Live mode', () => {
    setMode('live');
    qc.setQueryData(key, { items: [scan('mine')] });
    expect(scanCheckIn.read(qc, scope)).toEqual([]);
  });

  it('sees nothing signed out', () => {
    qc.setQueryData(['session'], { authenticated: false });
    qc.setQueryData(key, { items: [scan('mine')] });
    expect(scanCheckIn.read(qc, scope)).toEqual([]);
  });

  it('fetches again while it is read', async () => {
    // Another organization: an earlier test already started this one's timer.
    const fresh = { orgId: 'o9' };
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [apiScan('fresh')], nextCursor: null }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    scanCheckIn.read(qc, fresh);
    await vi.advanceTimersByTimeAsync(3100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(scanCheckIn.read(qc, fresh).map((r) => r.id)).toEqual(['fresh']);
  });
});
