import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { practiceCodeDigest } from '../../../shared/contracts/scan-practice-kit.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { COACH_COPY } from '../../../shared/copy/scan-practice.ts';
import '../../lib/test-utils.tsx';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { initialState } from '../machine/initial-state.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import type { PracticeApi } from '../practice/api.ts';
import { initialRun, reduce } from '../practice/machine.ts';
import { kitHas, type PracticeKit, personaOf, primeKit } from './kit.ts';
import { usePracticeLayer } from './practice-layer.tsx';
import { useKit, useKitCodes } from './use-kit.ts';

const SALT = 'salt-1';
const CODE = 'KIT-CODE-p1-0001';
const session = { scanner: { mode: 'test' }, staff: { id: 'dee' } } as unknown as ScanSession;

async function kitBody() {
  return {
    codeSalt: SALT,
    passes: [
      {
        passId: 'pass-1',
        personaId: 'p1',
        staffId: null,
        generation: 1,
        codeDigest: await practiceCodeDigest(SALT, CODE),
        mark: 'Practice',
      },
    ],
  };
}

function setup() {
  const request = vi.fn(async (_method: string, path: string) => {
    if (path === '/practice-kit/sync') return kitBody();
    if (path === '/practice-kit/codes')
      return { personas: [{ personaId: 'p1', practiceCode: CODE }] };
    return [];
  });
  const api = { request } as unknown as ScanApi;
  const store = createMemoryKeyValue();
  const s = initialState(0);
  function Harness() {
    const layer = usePracticeLayer({ api, session, s, now: () => 0, store });
    return (
      <>
        {layer.menuItem ? (
          <button type="button" onClick={layer.menuItem.onSelect}>
            menu
          </button>
        ) : null}
        {layer.layer}
      </>
    );
  }
  const codeCalls = () => request.mock.calls.filter((c) => c[1] === '/practice-kit/codes');
  return { request, store, codeCalls, Harness };
}

describe('kit membership by digest', () => {
  it('finds a kit code through its digest, and leaves nothing for any other read', async () => {
    const body = await kitBody();
    const kit = {
      codes: {},
      salt: body.codeSalt,
      digests: { [body.passes[0]?.codeDigest as string]: 'p1' as const },
    };
    expect(kitHas(kit, CODE)).toBe(false);
    await primeKit(kit, CODE);
    expect(kitHas(kit, CODE)).toBe(true);
    expect(personaOf(kit, CODE)).toBe('p1');
    await primeKit(kit, 'REAL-PASS-CODE');
    expect(kitHas(kit, 'REAL-PASS-CODE')).toBe(false);
    expect([...((kit as { reads?: Map<string, string> }).reads?.keys() ?? [])]).toEqual([CODE]);
  });
});

describe('practice codes on the layer', () => {
  it('fetches only when No printout opens, keeps nothing in the store, drops on close', async () => {
    const { request, store, codeCalls, Harness } = setup();
    render(<Harness />);
    await waitFor(() => expect(screen.getByText('menu')).toBeTruthy());
    expect(request.mock.calls.some((c) => c[1] === '/practice-kit/sync')).toBe(true);
    expect(codeCalls()).toHaveLength(0);

    fireEvent.click(screen.getByText('menu'));
    fireEvent.click(screen.getByText(COACH_COPY.noPrintout));
    await waitFor(() => expect(codeCalls()).toHaveLength(1));
    expect(codeCalls()[0]?.[0]).toBe('GET');
    await act(async () => {
      await Promise.resolve();
    });
    expect(JSON.stringify(await store.all())).not.toContain(CODE);

    // Closing the sheet drops them: opening it again asks again.
    fireEvent.click(screen.getByLabelText(/close/i));
    fireEvent.click(screen.getByText(COACH_COPY.noPrintout));
    await waitFor(() => expect(codeCalls()).toHaveLength(2));
    expect(JSON.stringify(await store.all())).not.toContain(CODE);
  });
});

describe('practice codes after Switch staff', () => {
  it("shows none of the previous person's codes once the kit changes", async () => {
    const kitFor = (salt: string): PracticeKit => ({ codes: {}, salt, digests: {} });
    let later: (v: unknown) => void = () => undefined;
    const getKitCodes = vi
      .fn()
      .mockResolvedValueOnce({ personas: [{ personaId: 'p1', practiceCode: 'FIRST' }] })
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            later = res;
          }),
      );
    const calls = { getKitCodes } as unknown as PracticeApi;
    const first = kitFor('a');
    const hook = renderHook(
      ({ kit }: { kit: PracticeKit }) => useKitCodes(calls, kit, true, true),
      { initialProps: { kit: first } },
    );
    await waitFor(() => expect(hook.result.current?.codes.p1).toBe('FIRST'));

    hook.rerender({ kit: kitFor('b') });
    expect(hook.result.current?.codes).toEqual({});
    await act(async () => {
      later({ personas: [{ personaId: 'p1', practiceCode: 'SECOND' }] });
    });
    await waitFor(() => expect(hook.result.current?.codes.p1).toBe('SECOND'));
  });

  it('drops the codes when a refetch is refused', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const getKitCodes = vi
      .fn()
      .mockResolvedValueOnce({ personas: [{ personaId: 'p1', practiceCode: 'FIRST' }] })
      .mockRejectedValueOnce(new Error('404'));
    const calls = { getKitCodes } as unknown as PracticeApi;
    const kitFor = (salt: string): PracticeKit => ({ codes: {}, salt, digests: {} });
    const hook = renderHook(
      ({ kit }: { kit: PracticeKit }) => useKitCodes(calls, kit, true, true),
      { initialProps: { kit: kitFor('a') } },
    );
    await waitFor(() => expect(hook.result.current?.codes.p1).toBe('FIRST'));
    hook.rerender({ kit: kitFor('b') });
    await waitFor(() => expect(err).toHaveBeenCalled());
    expect(hook.result.current?.codes).toEqual({});
    err.mockRestore();
  });
});

it.each([
  [404, 'PRACTICE_KIT_NOT_FOUND', 0],
  [404, 'not_found', 1],
  [500, 'server_error', 1],
] as const)('handles kit sync failure %i %s', async (status, code, logCount) => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const syncKit = vi.fn().mockRejectedValue(new ScanApiError({ status, code }));
  const calls = { syncKit } as unknown as PracticeApi;
  try {
    const hook = renderHook(() => useKit(calls, true, 'dee'));
    await act(async () => {
      await syncKit.mock.results[0]?.value.catch(() => undefined);
    });
    expect(hook.result.current).toBeNull();
    expect(err).toHaveBeenCalledTimes(logCount);
  } finally {
    err.mockRestore();
  }
});

describe('the printed pack in the kit', () => {
  const PRINT = 'PRINT-CODE-p1-0001';
  const row = async (code: string, passId: string, staffId: string | null) => ({
    passId,
    personaId: 'p1',
    staffId,
    generation: 1,
    codeDigest: await practiceCodeDigest(SALT, code),
    mark: 'Practice',
  });

  it.each([
    ['shared first', [0, 1]],
    ['own first', [1, 0]],
  ])('a scan of the print pass stays in the kit and keeps the run (%s)', async (_n, order) => {
    const rows = [await row(PRINT, 'print-1', null), await row(CODE, 'own-1', 'dee')];
    const syncKit = vi.fn(async () => ({
      codeSalt: SALT,
      passes: order.map((i) => rows[i]),
    }));
    const calls = { syncKit } as unknown as PracticeApi;
    const hook = renderHook(() => useKit(calls, true, 'dee'));
    await waitFor(() => expect(hook.result.current).not.toBeNull());
    const kit = hook.result.current as PracticeKit;

    await primeKit(kit, PRINT);
    expect(kitHas(kit, PRINT)).toBe(true);
    expect(personaOf(kit, PRINT)).toBe('p1');
    // The person's own pass is the one a record opens by id.
    expect(personaOf(kit, 'own-1')).toBe('p1');
    expect(kit.passIds?.p1).toBe('own-1');

    const started = reduce(initialRun(), {
      type: 'start',
      round: 'scanner',
      run: 'round',
      steps: ['scanner.green'],
      mode: 'test',
      now: 1,
    }).state;
    const out = reduce(started, { type: 'scan', inKit: kitHas(kit, PRINT), mode: 'test', now: 2 });
    expect(out.state.status).toBe('running');
    expect(out.state.endedBy).not.toBe('foreign_code');
  });
});
