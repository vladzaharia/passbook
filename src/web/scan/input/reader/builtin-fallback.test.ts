import { describe, expect, it, vi } from 'vitest';
import { fakeClock } from '../../machine/store.test-support.ts';
import { BUILTIN_FALLBACK_MS, createBuiltInFallback } from './builtin-fallback.ts';

function setup() {
  const clock = fakeClock();
  const onChange = vi.fn();
  return { clock, onChange, f: createBuiltInFallback({ clock, onChange }) };
}

describe('built-in fallback', () => {
  it('turns the built-in off at once when a slot is ready', () => {
    const { f, onChange } = setup();
    f.slotReady(true);
    expect(f.builtInOn()).toBe(false);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('turns it back on 10 s after the slot drops', () => {
    const { f, clock, onChange } = setup();
    f.slotReady(true);
    f.slotReady(false);
    clock.advance(BUILTIN_FALLBACK_MS - 1);
    expect(f.builtInOn()).toBe(false);
    clock.advance(1);
    expect(f.builtInOn()).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('a slot that returns within 10 s keeps the built-in off', () => {
    const { f, clock, onChange } = setup();
    f.slotReady(true);
    f.slotReady(false);
    clock.advance(5000);
    f.slotReady(true);
    clock.advance(BUILTIN_FALLBACK_MS);
    expect(f.builtInOn()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('never changes while no slot was ready', () => {
    const { f, onChange } = setup();
    f.slotReady(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});
