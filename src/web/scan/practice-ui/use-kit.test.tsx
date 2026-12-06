import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { practiceCodeDigest } from '../../../shared/contracts/scan-practice-kit.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { COACH_COPY } from '../../../shared/copy/scan-practice.ts';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { initialState } from '../machine/initial-state.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import type { PracticeApi } from '../practice/api.ts';
import { kitHas, type PracticeKit, personaOf, primeKit } from './kit.ts';
import { usePracticeLayer } from './practice-layer.tsx';
import { useKitCodes } from './use-kit.ts';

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
