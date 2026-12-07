import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adapter as scanCheckIn } from './entities/scan-check-in.ts';
import { adapter as scanStaff } from './entities/scan-staff.ts';
import { adapter as sessionStatus } from './entities/session-status.ts';
import { setLessonStart } from './start-stamp.ts';

const scope = { orgId: 'o1' };
let qc: QueryClient;

const staff = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  orgId: 'o1',
  name: id,
  role: 'desk',
  pinSetAt: 9000,
  disabledAt: null,
  ...over,
});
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
});
afterEach(() => {
  setLessonStart(0);
  vi.unstubAllGlobals();
});

describe('scan-staff adapter', () => {
  const key = ['admin', 'scanning', 'staff', 'o1', 'test', ''];
  it('keeps staff whose PIN was set since the lesson began, and drops the options list', () => {
    qc.setQueryData(key, {
      items: [staff('new'), staff('old', { pinSetAt: 1000 }), staff('none', { pinSetAt: null })],
    });
    qc.setQueryData(['admin', 'scanning', 'staff', 'options', 'o1'], { items: [staff('opt')] });
    expect(scanStaff.read(qc, scope).map((r) => r.id)).toEqual(['new']);
  });

  it('leaves out disabled staff and other orgs', () => {
    qc.setQueryData(key, {
      items: [staff('gone', { disabledAt: 7000 }), staff('away', { orgId: 'o2' }), staff('ok')],
    });
    expect(scanStaff.read(qc, scope).map((r) => r.id)).toEqual(['ok']);
  });

  it('marks a PIN set again, never reads the PIN', () => {
    qc.setQueryData(key, { items: [staff('s1')] });
    expect(scanStaff.read(qc, scope)[0]?.pinRenewed).toBe(false);
    qc.setQueryData(key, { items: [staff('s1', { pinSetAt: 9500 })] });
    const row = scanStaff.read(qc, scope)[0];
    expect(row?.pinRenewed).toBe(true);
    expect(Object.keys(row ?? {}).some((k) => /^pin(Code|Value)?$/.test(k))).toBe(false);
  });

  it('does not tick a kept person from an earlier run', () => {
    qc.setQueryData(key, { items: [staff('kept', { pinSetAt: 1000 })] });
    expect(scanStaff.read(qc, scope)).toEqual([]);
  });
});

describe('session-status adapter', () => {
  it('reads the cached session lists', () => {
    qc.setQueryData(['admin', 'scanning', 'sessions', 'list', 'o1', true], {
      pages: [{ items: [{ id: 's1', orgId: 'o1', status: 'paused' }] }],
    });
    expect(sessionStatus.read(qc, scope).map((r) => r.status)).toEqual(['paused']);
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
