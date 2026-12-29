import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_TIMING } from '../timing.ts';
import { peekBundle } from './commands-bundle.ts';
import { fixtureOutcome, states } from './fixtures.test-support.ts';
import type { ScanDeps } from './ports.ts';
import { answerOf, at, readOf, requestKey, resetIds, step } from './reduce.test-support.ts';

beforeEach(resetIds);

const bundle = { id: 'b1', name: 'Family', size: 4, checkedIn: 1 };

function okVerdict(over: object = {}) {
  const r = step(states.ready(), readOf('AAAA1111'));
  return step(r.state, answerOf(requestKey(r.cmds), 'ok', null, over), at(100));
}

describe('asking which bundle stands behind a check-in', () => {
  it('an ok door verdict for a flagged pass asks once, for the pass just scanned', () => {
    const v = okVerdict({ inBundle: true });
    const peek = v.cmds.filter((c) => c.c === ('bundle' as never));
    expect(peek).toEqual([
      expect.objectContaining({ c: 'bundle', scanId: v.state.recent[0]?.scanId }),
    ]);
  });

  it('does not ask for a pass that is in no bundle: no extra trip on a plain scan', () => {
    expect(okVerdict().cmds.some((c) => c.c === ('bundle' as never))).toBe(false);
  });

  it('does not ask when the answer already has the bundle, ran a group, or was a refusal', () => {
    const asked = (cmds: { c: string }[]) => cmds.some((c) => c.c === 'bundle');
    expect(asked(okVerdict({ inBundle: true, bundle }).cmds)).toBe(false);
    expect(
      asked(
        okVerdict({ inBundle: true, group: { total: 2, done: 2, already: 0, refused: 0 } }).cmds,
      ),
    ).toBe(false);
    const r = step(states.ready(), readOf('BBBB2222'));
    const refused = step(r.state, answerOf(requestKey(r.cmds), 'refused', 'voided'), at(100));
    expect(asked(refused.cmds)).toBe(false);
  });

  it('shows the bundle on the verdict and holds it for the tap', () => {
    const v = okVerdict({ inBundle: true });
    const scanId = v.state.recent[0]?.scanId as string;
    const l0 = v.state.loop;
    const closeAt0 = l0.s === 'verdict' ? l0.closeAt : null;
    const r = step(v.state, { type: 'bundle', scanId, bundle }, at(300));
    expect(r.state.loop).toMatchObject({ s: 'verdict', outcome: { bundle } });
    if (r.state.loop.s === 'verdict') expect(r.state.loop.closeAt).toBeGreaterThan(closeAt0 ?? 0);
    expect(r.state.recent[0]?.outcome.bundle).toEqual(bundle);
  });

  it('keeps the optional receipt on the live visit when a bundle arrives', () => {
    const receipt = { receiptOffer: true as const, receiptLocator: '7'.repeat(32) };
    const v = okVerdict({ inBundle: true, ...receipt });
    const scanId = v.state.recent[0]?.scanId as string;
    const r = step(v.state, { type: 'bundle', scanId, bundle }, at(300));
    expect(r.state.loop).toMatchObject({ s: 'verdict', outcome: { bundle, ...receipt } });
    expect(r.state.recent[0]?.outcome).not.toHaveProperty('receiptOffer');
    expect(r.state.recent[0]?.outcome).not.toHaveProperty('receiptLocator');
  });

  it('ignores a bundle for a verdict that is no longer on screen', () => {
    const v = okVerdict();
    const r = step(v.state, { type: 'bundle', scanId: 'someone-else', bundle }, at(300));
    expect(r.state).toBe(v.state);
  });
});

const tick = (s: ReturnType<typeof okVerdict>['state'], ms: number) =>
  step(s, { type: 'tick' }, at(ms));
const closeOf = (st: ReturnType<typeof okVerdict>['state']) =>
  st.loop.s === 'verdict' ? st.loop.closeAt : null;

describe('a slow bundle answer', () => {
  it('keeps the verdict up past the plain hold, to the peek cap only', () => {
    const asked = okVerdict({ inBundle: true });
    expect(closeOf(asked.state)).toBe(at(100 + SCAN_TIMING.PEEK_HOLD));
    expect(closeOf(okVerdict().state)).toBe(at(100 + SCAN_TIMING.OK_HOLD));
  });

  it('answered between the plain hold and the cap: the group shows for the group hold', () => {
    const v = okVerdict({ inBundle: true });
    const scanId = v.state.recent[0]?.scanId as string;
    const t = SCAN_TIMING.OK_HOLD + 400;
    const open = tick(v.state, t);
    expect(open.state.loop.s).toBe('verdict');
    const r = step(open.state, { type: 'bundle', scanId, bundle }, at(t));
    expect(r.state.loop).toMatchObject({ s: 'verdict', outcome: { bundle } });
    expect(closeOf(r.state)).toBeGreaterThan(at(t + SCAN_TIMING.PEEK_HOLD));
  });

  it('answered with everyone in: the hold falls back to the plain one', () => {
    const v = okVerdict({ inBundle: true });
    const scanId = v.state.recent[0]?.scanId as string;
    const r = step(
      v.state,
      { type: 'bundle', scanId, bundle: { ...bundle, checkedIn: 4 } },
      at(300),
    );
    expect(closeOf(r.state)).toBe(at(100 + SCAN_TIMING.OK_HOLD));
  });

  it('answered after the cap: attached to the row, the verdict is not reopened', () => {
    const v = okVerdict({ inBundle: true });
    const scanId = v.state.recent[0]?.scanId as string;
    const t = SCAN_TIMING.PEEK_HOLD + 500;
    const closed = tick(v.state, t);
    expect(closed.state.loop.s).not.toBe('verdict');
    const r = step(closed.state, { type: 'bundle', scanId, bundle }, at(t + 10));
    expect(r.state.loop.s).toBe(closed.state.loop.s);
    expect(r.state.recent[0]?.outcome.bundle).toEqual(bundle);
  });

  it('a new read during the hold replaces it at once; the late answer joins the older row', () => {
    const v = okVerdict({ inBundle: true });
    const scanId = v.state.recent[0]?.scanId as string;
    const next = step(
      v.state,
      readOf('CCCC3333'),
      at(100 + SCAN_TIMING.NEXT_SCAN_AFTER_VERDICT + 10),
    );
    expect(next.state.loop.s).toBe('checking');
    expect(next.cmds.some((c) => c.c === 'act')).toBe(true);
    const late = step(next.state, { type: 'bundle', scanId, bundle }, at(1500));
    expect(late.state.loop.s).toBe('checking');
    expect(late.state.recent.find((r) => r.scanId === scanId)?.outcome.bundle).toEqual(bundle);
  });
});

describe('the peek request', () => {
  it('resolves the same code and reports the bundle it finds', async () => {
    const dispatch = vi.fn();
    const resolve = vi.fn(async () => fixtureOutcome('ready', null, { bundle }));
    const deps = {
      api: { resolve },
      clock: { now: () => 1 },
      base: () => ({}),
    } as unknown as ScanDeps;
    peekBundle(
      deps,
      { dispatch },
      {
        c: 'bundle',
        key: 'k',
        scanId: 's1',
        input: { code: 'AAAA1111', method: 'camera' } as never,
      },
    );
    await vi.waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith({ type: 'bundle', scanId: 's1', bundle }),
    );
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'k',
        input: { code: 'AAAA1111', method: 'camera' },
      }),
      expect.anything(),
    );
  });

  it('says nothing for a pass in no bundle', async () => {
    const dispatch = vi.fn();
    const none = {
      api: { resolve: async () => fixtureOutcome('ready') },
      clock: { now: () => 1 },
      base: () => ({}),
    } as unknown as ScanDeps;
    const cmd = {
      c: 'bundle' as const,
      key: 'k',
      scanId: 's',
      input: { code: 'A', method: 'camera' } as never,
    };
    peekBundle(none, { dispatch }, cmd);
    await new Promise((r) => setTimeout(r, 20));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('retries a failed request once, then logs a stable code and says nothing', async () => {
    const dispatch = vi.fn();
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const resolve = vi.fn(async () => {
      throw new Error('offline');
    });
    const deps = {
      api: { resolve },
      clock: { now: () => 1 },
      base: () => ({}),
    } as unknown as ScanDeps;
    peekBundle(
      deps,
      { dispatch },
      {
        c: 'bundle',
        key: 'k',
        scanId: 's',
        input: { code: 'A', method: 'camera' } as never,
      },
    );
    await vi.waitFor(() => expect(info).toHaveBeenCalledWith('scan.bundle.peek_failed'));
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(dispatch).not.toHaveBeenCalled();
    info.mockRestore();
  });

  it('succeeds on the retry when the first try fails', async () => {
    const dispatch = vi.fn();
    const resolve = vi
      .fn()
      .mockRejectedValueOnce(new Error('slow'))
      .mockResolvedValueOnce(fixtureOutcome('ready', null, { bundle }));
    const deps = {
      api: { resolve },
      clock: { now: () => 1 },
      base: () => ({}),
    } as unknown as ScanDeps;
    peekBundle(
      deps,
      { dispatch },
      {
        c: 'bundle',
        key: 'k',
        scanId: 's',
        input: { code: 'A', method: 'camera' } as never,
      },
    );
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
  });
});
