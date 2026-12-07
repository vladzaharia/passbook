/**
 * The operator's shortcut map. A pure resolver: a key, the focus zone and what is open in, a
 * command out. Nothing here touches the DOM, so every row of the map is testable and the `?`
 * sheet is drawn from the same table.
 */

import { LOOK_COPY } from '../../../shared/copy/scan-operator-look.ts';
import type { ScanMode } from '../machine/identify-state.ts';
import type { RowList } from './lists/row-keys.ts';

export type OperatorView = 'activity' | 'problems' | 'inside';

/** Where focus is: the command field, another text control (a note), or anywhere else. */
export type Zone = 'search' | 'text' | 'record';

export type Command =
  | { c: 'focus-search' }
  | { c: 'clear' }
  | { c: 'blur-field' }
  | { c: 'focus-record' }
  | { c: 'close-record' }
  | { c: 'move'; by: 1 | -1 }
  | { c: 'open' }
  | { c: 'primary' }
  | { c: 'check-in-row' }
  | { c: 'save-text' }
  | { c: 'out' }
  | { c: 'note' }
  | { c: 'photo' }
  | { c: 'safe' }
  | { c: 'gone' }
  | { c: 'undo' }
  | { c: 'view'; view: OperatorView }
  | { c: 'walk-in' }
  | { c: 'help' }
  | { c: 'mode'; mode: ScanMode }
  | { c: 'type'; ch: string };

export interface KeyInput {
  key: string;
  code: string;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  composing: boolean;
}

export type Platform = 'mac' | 'win' | 'linux';

export function detectPlatform(): Platform {
  const p = typeof navigator === 'undefined' ? '' : navigator.platform;
  return /Mac|iPhone|iPad/.test(p) ? 'mac' : /Linux|X11/.test(p) ? 'linux' : 'win';
}

/** Shortcut text for this platform: ⌘ is Ctrl off a Mac, ⌥ is Alt (Alt+Shift on Linux, where Alt+digit switches tabs). */
export function keyLabel(text: string, platform: Platform = detectPlatform()): string {
  if (platform === 'mac') return text;
  return text.replace('⌘', 'Ctrl+').replace('⌥', platform === 'linux' ? 'Alt+Shift+' : 'Alt+');
}

const SPOKEN: Record<string, string> = {
  '↵': 'Enter',
  Esc: 'Escape',
  '↑': 'Up',
  '↓': 'Down',
  '/': 'Slash',
  '?': 'Question mark',
};

/** A cap as aria-keyshortcuts names it: `⌘↵` is `Meta+Enter` on a Mac and `Control+Enter` elsewhere. */
export function ariaKeys(text: string, platform: Platform = detectPlatform()): string {
  const ARIA: Record<string, string> = {
    '↵': 'Enter',
    Esc: 'Escape',
    '?': 'Shift+?',
    '↑': 'ArrowUp',
    '↓': 'ArrowDown',
  };
  const range = /^⌥(\d)-(\d)$/.exec(text);
  if (range) {
    const [from, to] = [Number(range[1]), Number(range[2])];
    return Array.from({ length: to - from + 1 }, (_, i) => ariaKeys(`⌥${from + i}`, platform)).join(
      ' ',
    );
  }
  let rest = text;
  const mods: string[] = [];
  if (rest.startsWith('⌘')) {
    mods.push(platform === 'mac' ? 'Meta' : 'Control');
    rest = rest.slice(1);
  }
  if (rest.startsWith('⌥')) {
    mods.push('Alt');
    if (platform === 'linux') mods.push('Shift');
    rest = rest.slice(1);
  }
  return [...mods, ARIA[rest] ?? rest].join('+');
}

/** A cap as a person says it: "Command Enter", "Control Enter", "Option 1". */
export function spokenKeys(text: string, platform: Platform = detectPlatform()): string {
  const words: string[] = [];
  let rest = text;
  if (rest.startsWith('⌘')) {
    words.push(platform === 'mac' ? 'Command' : 'Control');
    rest = rest.slice(1);
  }
  if (rest.startsWith('⌥')) {
    words.push(platform === 'linux' ? 'Alt Shift' : platform === 'mac' ? 'Option' : 'Alt');
    rest = rest.slice(1);
  }
  words.push(SPOKEN[rest] ?? rest);
  return words.join(' ');
}

export interface KeyContext {
  platform: Platform;
  /** The focused control holds text, so ⌘Z there is its own undo. */
  textHere: boolean;
  /** A printable key came in the last 250 ms: an Enter now may be the end of a slow reader's code. */
  typingRecently: boolean;
  zone: Zone;
  /** The key's target takes Enter itself: a button, link, tab, option or menu item. */
  interactive: boolean;
  /** The views that exist, in tab order: ⌥1 is the first. */
  views: readonly OperatorView[];
  fieldText: boolean;
  /** A person is open or a scan's result is on show. */
  record: boolean;
  /** The Console shows one pane at a time (under 1024 px), and `front` says which. */
  compact?: boolean;
  front?: 'list' | 'record';
  rollCall: boolean;
  walkIn: boolean;
  /** The session may look people up: C is Check in, I is Look up. */
  modes?: boolean;
  /** The list whose row holds focus: O acts on a Who's in row, S and X on a roll-call row, with no record open. */
  rowList?: RowList | null;
  /** This device has a scan it may undo now. */
  undoable: boolean;
}

export interface Resolved {
  command: Command;
  /** A bare character: it waits out the quiet gap, so a reader's burst can claim it first. */
  deferred: boolean;
  /** The browser's own handling of the key is cancelled. */
  prevent: boolean;
}

const now = (command: Command, prevent = true): Resolved => ({ command, deferred: false, prevent });
const later = (command: Command, prevent = true): Resolved => ({
  command,
  deferred: true,
  prevent,
});

/** A character a reader's keys can produce: one printable key, no chord. */
export function isPrintable(k: KeyInput): boolean {
  return k.key.length === 1 && !k.ctrl && !k.meta && !k.alt;
}

/** The person is what the keys act on: open, and in compact also the pane in front, never one behind the list. */
const personHere = (c: KeyContext): boolean => c.record && (!c.compact || c.front === 'record');

function chord(k: KeyInput, c: KeyContext): Resolved | null {
  const mod = c.platform === 'mac' ? k.meta : k.ctrl;
  const stray = c.platform === 'mac' ? k.ctrl : k.meta;
  const letter = k.key.toLowerCase();
  if (stray) return null;
  if (mod && !k.alt) {
    if (k.key === 'Enter') {
      // One chord means do it: the row's check in from the field, the primary in a record, Save in a note.
      if (c.zone === 'search') return now({ c: 'check-in-row' });
      if (c.zone === 'text') return now({ c: 'save-text' });
      return personHere(c) ? now({ c: 'primary' }) : null;
    }
    if (letter === 'k') return now({ c: 'focus-search' });
    // A text control keeps its own undo; with nothing to undo the browser keeps ⌘Z too.
    if (letter === 'z' && !k.shift)
      return c.undoable && (c.zone === 'record' || !c.textHere) ? now({ c: 'undo' }) : null;
    return null;
  }
  const alt = k.alt && !mod && (c.platform !== 'linux' || k.shift);
  if (alt) {
    if (k.code === 'KeyN') return c.walkIn ? now({ c: 'walk-in' }) : null;
    const digit = /^Digit([1-9])$/.exec(k.code);
    const view = digit ? c.views[Number(digit[1]) - 1] : undefined;
    return view ? now({ c: 'view', view }) : null;
  }
  return null;
}

function inField(k: KeyInput, c: KeyContext): Resolved | null {
  if (k.key === 'Escape') {
    if (c.fieldText) return now({ c: 'clear' });
    // Compact, a person in front: Esc goes to them; the next Esc (from there) is Back.
    return now({ c: c.compact && personHere(c) ? 'focus-record' : 'blur-field' });
  }
  if (k.key === 'ArrowDown') return now({ c: 'move', by: 1 });
  if (k.key === 'ArrowUp') return now({ c: 'move', by: -1 });
  if (k.key === 'Enter') return now({ c: 'open' });
  // A character in a field with text; on its own it asks for the sheet (a code never starts with it).
  if (k.key === '?' && !c.fieldText) return now({ c: 'help' });
  return null;
}

function inRecord(k: KeyInput, c: KeyContext): Resolved | null {
  const person = personHere(c);
  if (k.key === 'Escape') return person ? now({ c: 'close-record' }) : null;
  if (k.key === 'Enter')
    return person && !c.interactive && !c.typingRecently ? now({ c: 'primary' }) : null;
  if (!isPrintable(k)) return null;
  // Space is a button's key and a page's scroll: never the start of a search.
  if (k.key === ' ') return null;
  const letter = k.key.toLowerCase();
  if (k.key === '/') return later({ c: 'focus-search' });
  if (k.key === '?') return later({ c: 'help' });
  // Like N and O, C and I take the letter only with a person open; otherwise it starts a search.
  if (c.modes && person && !k.shift && letter === 'c')
    return later({ c: 'mode', mode: 'check_in' }, false);
  if (c.modes && person && !k.shift && letter === 'i')
    return later({ c: 'mode', mode: 'identify' }, false);
  if (c.rowList && !k.shift) {
    if (c.rowList === 'inside' && letter === 'o') return later({ c: 'out' }, false);
    if (c.rowList === 'roll' && letter === 's') return later({ c: 'safe' }, false);
    if (c.rowList === 'roll' && letter === 'x') return later({ c: 'gone' }, false);
  }
  if (person && !k.shift) {
    if (letter === 'o') return later({ c: 'out' }, false);
    if (letter === 'n') return later({ c: 'note' });
    if (letter === 'p') return later({ c: 'photo' });
    if (c.rollCall && letter === 's') return later({ c: 'safe' }, false);
    if (c.rollCall && letter === 'x') return later({ c: 'gone' }, false);
  }
  return later({ c: 'type', ch: k.key }, false);
}

export function resolveKey(k: KeyInput, c: KeyContext): Resolved | null {
  if (k.composing) return null;
  const chorded = chord(k, c);
  if (chorded || k.ctrl || k.meta || k.alt) return chorded;
  if (c.zone === 'text') return null;
  return c.zone === 'search' ? inField(k, c) : inRecord(k, c);
}

export interface ShortcutRow {
  id: string;
  group: 'find' | 'record' | 'lists' | 'anywhere';
  keys: readonly string[];
  label: string;
  /** Shown only when the key does something here. */
  when?: 'record' | 'rollCall' | 'views' | 'walkIn' | 'modes';
  /** Look up shows no person to act on this way: the row is left out of the sheet. */
  lookUp?: 'never' | 'withRecord';
}

/** The list-switch keys for `n` views, as the sheet and the status bar both show them. */
export const viewKeys = (n: number): string => `⌥1-${n}`;

/** What the `?` sheet lists. `⌘` is drawn as Ctrl off a Mac. */
export const SHORTCUTS: readonly ShortcutRow[] = [
  { id: 'scan', group: 'anywhere', keys: ['Scan'], label: 'Scan a code, from anywhere' },
  { id: 'search', group: 'find', keys: ['/', '⌘K'], label: 'Search' },
  { id: 'move', group: 'find', keys: ['↑', '↓'], label: 'Move' },
  { id: 'open', group: 'find', keys: ['↵'], label: 'Open, or scan a typed code' },
  { id: 'check-in-row', group: 'find', keys: ['⌘↵'], label: 'Check in' },
  { id: 'clear', group: 'find', keys: ['Esc'], label: 'Clear, then leave the field' },
  { id: 'walk-in', group: 'find', keys: ['⌥N'], label: 'Add a walk-in', when: 'walkIn' },
  { id: 'mode', group: 'find', keys: ['C', 'I'], label: LOOK_COPY.keys.mode, when: 'modes' },
  { id: 'primary', group: 'record', keys: ['↵', '⌘↵'], label: 'Primary action', when: 'record' },
  { id: 'out', group: 'record', keys: ['O'], label: 'Mark out', when: 'record', lookUp: 'never' },
  {
    id: 'note',
    group: 'record',
    keys: ['N'],
    label: 'Add a note',
    when: 'record',
    lookUp: 'withRecord',
  },
  {
    id: 'photo',
    group: 'record',
    keys: ['P'],
    label: 'Add a photo',
    when: 'record',
    lookUp: 'never',
  },
  { id: 'safe', group: 'record', keys: ['S'], label: 'Safe', when: 'rollCall' },
  { id: 'gone', group: 'record', keys: ['X'], label: 'Out', when: 'rollCall' },
  { id: 'close', group: 'record', keys: ['Esc'], label: 'Close person', when: 'record' },
  { id: 'views', group: 'lists', keys: [viewKeys(2)], label: 'Switch list', when: 'views' },
  { id: 'undo', group: 'anywhere', keys: ['⌘Z'], label: 'Undo last' },
  { id: 'help', group: 'anywhere', keys: ['?'], label: 'This sheet' },
];
