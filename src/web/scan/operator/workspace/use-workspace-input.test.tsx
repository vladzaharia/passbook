import { act, renderHook } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { DOCKED_KEYBOARD_PX } from './input-mode.ts';
import { pinnedInput, useWorkspaceInput } from './use-workspace-input.ts';

const sessionWith = (input?: string | null) =>
  ({ workspace: { device: input === undefined ? {} : { input } } }) as unknown as ScanSession;
const mount = (session: ScanSession) => {
  const appRef = createRef<HTMLElement>();
  return renderHook(() => useWorkspaceInput(session, appRef));
};

describe('the admin input pin', () => {
  beforeEach(() => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
  });
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    ['touch', 'touch'],
    ['keys', 'keys'],
    ['auto', undefined],
    [null, undefined],
    [undefined, undefined],
  ] as const)('reads %s as %s', (input, pinned) => {
    expect(pinnedInput(sessionWith(input))).toBe(pinned);
  });

  it('has no pin without a workspace', () => {
    expect(pinnedInput({} as ScanSession)).toBeUndefined();
  });

  it('Touch ignores a hardware key', () => {
    const { result } = mount(sessionWith('touch'));
    act(() => result.current.hardwareKey());
    expect(result.current.mode).toBe('touch');
  });

  it('Keyboard ignores the on-screen keyboard', () => {
    const { result } = mount(sessionWith('keys'));
    act(() => result.current.inset(DOCKED_KEYBOARD_PX + 200));
    expect(result.current.mode).toBe('keys');
  });

  it('Automatic still follows the signals', () => {
    const { result } = mount(sessionWith('auto'));
    act(() => result.current.inset(DOCKED_KEYBOARD_PX + 200));
    expect(result.current.mode).toBe('touch');
    act(() => result.current.hardwareKey());
    expect(result.current.mode).toBe('touch');
  });
});
