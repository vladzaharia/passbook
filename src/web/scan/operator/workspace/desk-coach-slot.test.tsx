import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';
import type { PracticeStepId } from '../../../../shared/contracts/scan-practice.ts';
import { createPracticeStore } from '../../practice/store.ts';
import { Coach } from '../../practice-ui/coach.tsx';
import type { DeskInput } from '../../practice-ui/desk-copy.ts';
import { DeskViewContext } from '../../practice-ui/desk-signal.tsx';
import { FIXTURE_KIT } from '../../practice-ui/fixtures.test-support.ts';
import { coachView } from '../../practice-ui/view.ts';
import { DeskCoachSlot } from './desk-coach-slot.tsx';
import { type InputMode, InputModeContext } from './input-mode.ts';

const at = (id: PracticeStepId) => {
  const store = createPracticeStore({
    sync: { send: async () => undefined },
    now: () => 1,
    mode: 'test',
    inKit: () => true,
  });
  store.startRun({ round: 'desk', run: 'round' });
  while (store.getSnapshot().step?.id !== id) store.dispatch({ type: 'skip', now: 1 });
  return store.getSnapshot();
};

/** The slot as the workspace draws it: the coach worded for the console's current input mode. */
function slot(id: PracticeStepId, mode: InputMode) {
  const snap = at(id);
  const coach = (input: DeskInput) => {
    const view = coachView(snap, 'Scenario.', 5, null, input, 'mac');
    return view ? (
      <Coach view={view} kit={FIXTURE_KIT} compact={false} onNext={vi.fn()} onMenu={vi.fn()} />
    ) : null;
  };
  return render(
    <InputModeContext.Provider value={mode}>
      <DeskViewContext.Provider value={{ coach, offer: null, replay: null }}>
        <DeskCoachSlot where="list" recordFront={false} />
      </DeskViewContext.Provider>
    </InputModeContext.Provider>,
  );
}

const STEPS = ['desk.find', 'desk.problems', 'desk.whos_in', 'desk.family', 'desk.notes'] as const;

describe('Desk coach, keyboard mode', () => {
  it('names the keys of chapter 1: search, open, check in, undo', () => {
    slot('desk.find', 'keys');
    const text = screen.getAllByText(/Press \//)[0]?.textContent ?? '';
    expect(text).toMatch(/↓.*↵.*↵ checks in.*⌘Z/);
    expect(text).not.toContain('⌘↵');
    expect(text).not.toMatch(/\bTap\b/);
  });
  it.each(STEPS)('%s says Press, never Tap', (id) => {
    const { container } = slot(id, 'keys');
    const text = container.querySelector('.op-coach-slot')?.textContent ?? '';
    expect(text).toMatch(/Press|⌘|⌥/);
    expect(text).not.toMatch(/\bTap\b/);
  });
  it('reads Ctrl and Alt off a Mac', () => {
    const view = coachView(at('desk.problems'), '', 5, null, 'keys', 'win');
    expect(view?.instruction).toContain('Alt+2');
    expect(coachView(at('desk.find'), '', 5, null, 'keys', 'win')?.instruction).toContain('Ctrl+Z');
  });
});

describe('Desk coach, Your call scenario', () => {
  it.each(['keys', 'touch'] as const)(
    '%s: the scenario is its own line, not in the instruction',
    (mode) => {
      slot('desk.problems', mode);
      const scenario = screen.getByTestId('coach-scenario');
      const instruction = screen.getByTestId('coach-instruction');
      expect(scenario.textContent).toBe('Scenario.');
      expect(instruction.textContent).not.toContain('Scenario.');
      expect(instruction.contains(scenario)).toBe(false);
    },
  );
  it('a step with no call has no scenario line', () => {
    slot('desk.find', 'keys');
    expect(screen.queryByTestId('coach-scenario')).toBeNull();
  });
});

describe('Desk coach, touch mode', () => {
  it('names the taps of chapter 1 and no key', () => {
    slot('desk.find', 'touch');
    const text = screen.getAllByText(/Tap Find/)[0]?.textContent ?? '';
    expect(text).toMatch(/Tap Check in.*tap Undo/);
    expect(text).not.toMatch(/[⌘⌥↵↓]/);
  });
  it.each(STEPS)('%s says Tap and names no key', (id) => {
    const { container } = slot(id, 'touch');
    const text = container.querySelector('.op-coach-slot')?.textContent ?? '';
    expect(text).toMatch(/\bTap\b/);
    expect(text).not.toMatch(/[⌘⌥↵]|Press/);
  });
});
