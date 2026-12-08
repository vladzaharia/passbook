import type {
  SessionCustomerSettings,
  VerdictSettings,
} from '../../../shared/contracts/scan-customer-display.ts';
import { CUSTOMER_COPY, CUSTOMER_VERDICT_COPY } from '../../../shared/copy/scan-customer.ts';
import {
  usableVerdictWord,
  type VerdictWordSlot,
  verdictLineIssue,
} from '../../../shared/verdict-words.ts';

/** The words the customer screen's band can be set to: the verdict slots that name a state. */
export type BandSlot = 'in' | 'out' | 'hold' | 'desk';

/** What `resolveVerdict` reads, most specific first: only words, never routes, icons or reason copy. */
export interface VerdictLayers {
  /** The pass's template doc, `display.customer.verdict`: in, out and value only, never desk or hold. */
  template?: { in?: string; out?: string; value?: string };
  /** The device's verdict settings, the session's device override first, then the scanner's own. */
  device?: ReadonlyArray<Pick<VerdictSettings, 'style' | 'slots'> | undefined>;
  /** The session's own voice (`words`; `refusedLine` aliases `words.desk`). */
  session?: Pick<SessionCustomerSettings, 'refusedLine' | 'verdict'>;
}

const DEFAULT_STYLE = 'v1';

function styleOf(layers: VerdictLayers): keyof typeof CUSTOMER_VERDICT_COPY {
  for (const device of layers.device ?? []) if (device?.style) return device.style;
  return DEFAULT_STYLE;
}

/** A word's own slot rules can fail after a lint change: a failing stored word reads as unset. */
function stored(word: string | undefined, slot: VerdictWordSlot): string | undefined {
  const fallback = '';
  const used = usableVerdictWord(word, slot, fallback);
  return used === '' ? undefined : used;
}

function wordFor(layers: VerdictLayers, slot: BandSlot): string | undefined {
  if (slot === 'in' || slot === 'out') {
    const fromTemplate = stored(layers.template?.[slot], slot);
    if (fromTemplate) return fromTemplate;
  }
  for (const device of layers.device ?? []) {
    const word = stored(device?.slots?.[slot]?.word, slot);
    if (word) return word;
  }
  const session = layers.session;
  const fromSession = stored(session?.verdict?.words?.[slot], slot);
  if (fromSession) return fromSession;
  // The legacy alias keeps its own, longer line rule (`verdictLineIssue`).
  const legacy = session?.refusedLine;
  if (slot === 'desk' && legacy !== undefined && verdictLineIssue(legacy, 'desk', 40) === null)
    return legacy;
  return undefined;
}

/** `{name}` becomes a first name, or goes with its comma when there is none; a word still holding a placeholder is no word. */
function filled(word: string, firstName: string | null): string | null {
  const text = firstName
    ? word.replaceAll('{name}', firstName)
    : word.replace(/\s*,?\s*\{name\}/g, '').trim();
  return text === '' || text.includes('{') ? null : text.slice(0, 40);
}

/**
 * The word a customer screen's band says for a state: the template's own word (in and out only),
 * then the device's, then the session's, then the style's default. It reads verdict words only and
 * never the reason copy (`SCAN_REASON_COPY`), which Rehearsal reads. `firstName` is the greeting
 * name, given only when the pass is visible and the session greets.
 */
export function resolveVerdict(
  layers: VerdictLayers,
  slot: BandSlot,
  firstName: string | null = null,
): string {
  const style = CUSTOMER_VERDICT_COPY[styleOf(layers)];
  const chosen = wordFor(layers, slot);
  const own = chosen ? filled(chosen, firstName) : null;
  if (own) return own;
  const base: Record<string, string | undefined> = style;
  const raw = slot === 'in' && !firstName ? (base.inAnon ?? base.in) : base[slot];
  const fromStyle = raw ? filled(raw, firstName) : null;
  if (fromStyle) return fromStyle;
  return slot === 'in'
    ? CUSTOMER_COPY.checkedIn
    : slot === 'out'
      ? CUSTOMER_COPY.checkedOut
      : slot === 'hold'
        ? CUSTOMER_COPY.holdHeadline
        : CUSTOMER_COPY.refusedLine;
}
