import { useEffect, useRef } from 'react';
import { WEDGE_SLOW, WEDGE_STANDARD } from '../input/wedge-detector.ts';
import { WEDGE_SCAN_EVENT } from '../input/wedge-source.ts';
import { HardwareJudge } from './hardware-judge.ts';
import {
  type Command,
  detectPlatform,
  isPrintable,
  type KeyContext,
  type KeyInput,
  resolveKey,
} from './keys.ts';
import { type GateClock, QuietGate, realClock } from './keys-gate.ts';
import { rowOfFocus } from './lists/row-keys.ts';
import { dialogOpen, isInteractive, zoneOf } from './workspace/focus.ts';

/** What the workspace knows that a key's meaning depends on. */
export type KeyFacts = Omit<
  KeyContext,
  'zone' | 'interactive' | 'platform' | 'textHere' | 'typingRecently'
> & {
  /** The open record's pass, so a deferred key still acts on the one it was pressed in. */
  recordId?: string | null;
};

/** What a deferred key was pressed on: it acts on this, whatever moved since. */
export interface Held {
  row: Element | null;
  recordId: string | null;
}

export const keyInputOf = (e: KeyboardEvent): KeyInput => ({
  key: e.key,
  code: e.code,
  alt: e.altKey,
  ctrl: e.ctrlKey,
  meta: e.metaKey,
  shift: e.shiftKey,
  composing: e.isComposing,
});

const hasText = (el: Element | null): boolean =>
  (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value.length > 0;

const stamp = (e: KeyboardEvent) => e.timeStamp;

export interface KeysOptions {
  clock?: GateClock;
  /** A key's time. The event's own stamp by default, so a long task cannot split a burst. */
  timeOf?: (e: KeyboardEvent) => number;
  /** Changes when the input mode does: a key waiting for its gap does not outlive a switch. */
  mode?: string;
  /** A key only a hardware keyboard sends: never a wedge's burst, never a key typed into a field. */
  onHardware?: () => void;
}

/** Commands that change who is in or out: a slow reader's keys must never reach them. */
const CHANGES_STATE = new Set(['out', 'safe', 'gone']);
/** They wait out the slow reader's gap, not the standard one, and any key behind them cancels them. */
const STATE_WAIT_MS = WEDGE_SLOW.maxGapMs + 1;

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const hardwareOnly = (k: KeyInput): boolean =>
  k.ctrl || k.meta || k.alt || ARROWS.has(k.key) || k.key === 'Escape' || k.key === 'Tab';

/**
 * One keydown listener for the whole workspace. It runs after the wedge source's capture
 * listener, so a reader's burst has already been taken as a scan and its Enter prevented. Even so
 * a printable key waits out the quiet gap before it acts, and a key that has company inside the
 * gap is held: a scan lands and never fires a shortcut or types into the field, and a fast typist's
 * run is replayed into search once the wedge has declined it.
 */
export function useOperatorKeys(
  facts: () => KeyFacts,
  run: (command: Command, held?: Held) => void,
  options: KeysOptions = {},
): void {
  const { clock = realClock, timeOf = stamp, onHardware, mode } = options;
  const latest = useRef({ facts, run, onHardware });
  latest.current = { facts, run, onHardware };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a mode switch must rebuild the listeners
  useEffect(() => {
    // The replay waits for the wedge's idle flush, which ends a scan sent without a terminator.
    const gate = new QuietGate(clock, WEDGE_STANDARD.maxGapMs, WEDGE_STANDARD.idleAcceptMs + 50);
    const platform = detectPlatform();
    const judge = new HardwareJudge(clock, () => latest.current.onHardware?.());
    const replay = (text: string) => {
      if (zoneOf(document.activeElement) === 'record' && !dialogOpen()) {
        latest.current.onHardware?.();
        latest.current.run({ c: 'type', ch: text });
      }
    };
    const onScan = () => {
      gate.scanSeen();
      judge.discard();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const input = keyInputOf(e);
      const target = e.target instanceof Element ? e.target : document.activeElement;
      const zone = zoneOf(target);
      const t = timeOf(e);
      // How long the keyboard was quiet before this key: a shortcut needs a quiet lead-in.
      const quietBefore = gate.sinceLast(t);
      // Any key right behind a waiting O, S or X means a run: the letter was a reader's, not a request.
      // Any other key (arrows, Esc, a chord) means the person moved on: nothing waits for them.
      if (!MODIFIERS.has(e.key)) gate.cancel();
      // A slow reader's code ends in Tab or Enter: that key is part of the scan, not a keyboard's.
      const ended = (e.key === 'Tab' || e.key === 'Enter') && judge.ends(t);
      if (isPrintable(input)) {
        judge.extend(t);
        if (gate.printable(t) === 'burst') {
          if (zone === 'record' && input.key !== ' ' && !dialogOpen()) gate.hold(input.key, replay);
          return;
        }
        // A lone key after a fast run belongs to the run: a typist's rhythm is fast pair, then slower.
        // While the run is undecided no key of it may act as a shortcut.
        if (gate.holding() && zone === 'record' && input.key !== ' ' && !dialogOpen()) {
          gate.hold(input.key, replay);
          return;
        }
      } else if (e.key === 'Enter' && zone === 'record' && gate.terminates(t)) return;
      // A wedge's Tab suffix lands inside the gap of its burst, even a slow reader's: a scanner, not a keyboard.
      if (!ended && hardwareOnly(input) && quietBefore > WEDGE_SLOW.maxGapMs)
        latest.current.onHardware?.();
      if (e.defaultPrevented || dialogOpen()) return;
      if (e.repeat && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const resolved = resolveKey(input, {
        ...latest.current.facts(),
        platform,
        zone,
        interactive: isInteractive(target),
        textHere: hasText(target),
        // A slow reader's last key can land long after the rest: Enter after typing is not primary.
        typingRecently: gate.sinceLast(t) < WEDGE_SLOW.idleAcceptMs,
      });
      if (!resolved) return;
      // A letter shortcut right behind other keys is a slow reader's data, not a request.
      if (
        resolved.deferred &&
        resolved.command.c !== 'type' &&
        quietBefore < WEDGE_SLOW.idleAcceptMs
      )
        return;
      if (resolved.prevent) e.preventDefault();
      const { command } = resolved;
      // A letter outside a field that the gate lets through may be a person: the judge decides.
      const typed = isPrintable(input) && zone === 'record';
      const held: Held = {
        row: rowOfFocus(),
        recordId: latest.current.facts().recordId ?? null,
      };
      if (resolved.deferred) {
        gate.hold(input.key, replay);
        gate.defer(
          () => {
            if (typed) judge.start(t);
            latest.current.run(command, held);
          },
          CHANGES_STATE.has(command.c) ? STATE_WAIT_MS : undefined,
        );
      } else {
        gate.drop();
        latest.current.run(command);
      }
    };
    const cancel = () => gate.cancel();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('blur', cancel);
    window.addEventListener(WEDGE_SCAN_EVENT, onScan);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener(WEDGE_SCAN_EVENT, onScan);
      gate.dispose();
      judge.dispose();
    };
  }, [clock, timeOf, mode]);
}
