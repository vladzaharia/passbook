/**
 * The guardrails on a customer verdict word, the same in Console and the API (Marquee 05 §4.3).
 * Pure: a zod refine calls it. Each issue is one sentence. English only; a word in another
 * language gets no blocklist coverage and is admin-attested.
 */

export const VERDICT_WORD_SLOTS = ['in', 'out', 'value', 'hold', 'desk'] as const;
export type VerdictWordSlot = (typeof VERDICT_WORD_SLOTS)[number];

export const VERDICT_WORD_MAX_CHARS = 20;
export const VERDICT_WORD_MAX_WORDS = 4;

/** Words that tell a guest they were refused. Whole word, case-folded. */
export const REFUSAL_WORDS = [
  'denied',
  'deny',
  'refused',
  'rejected',
  'declined',
  'invalid',
  'expired',
  'banned',
  'blocked',
  'stop',
  'no entry',
  'not allowed',
  'failed',
  'error',
  'wrong',
  'fraud',
  'fake',
  'void',
  'suspended',
  'unpaid',
  'overdue',
  'sorry',
  'unfortunately',
  'problem',
  'issue',
  'cannot',
  "can't",
] as const;

/** A desk or hold word may not name why: that would tell the queue about the holder. */
export const REASON_WORDS = [
  'ticket',
  'balance',
  'payment',
  'age',
  'id',
  'capacity',
  'full',
  'time',
  'hours',
  'date',
  'plan',
  'member',
  'membership',
] as const;

/** Whole phrases that pass although they hold a reason word. */
export const DESK_PHRASE_ALLOWLIST = ['see a staff member'] as const;

const PLACEHOLDER = /\{([^{}]*)\}/g;
const KNOWN_PLACEHOLDERS = ['name', 'lane'];
const phrase = (list: readonly string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})s?(?![\\p{L}\\p{N}])`, 'iu');
const REFUSAL = phrase(REFUSAL_WORDS);
const REASON = phrase(REASON_WORDS);
const TIME = /\d|(?<![\p{L}\p{N}])(?:since|ago|until|minutes?|mins?|seconds?)(?![\p{L}\p{N}])/iu;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200d|\ufe0f/u;
const URL_LIKE =
  /https?:|www\.|(?<![\p{L}\p{N}])[\p{L}\p{N}-]+\.(?:com|net|org|io|app|mobile|im|co|dev)(?![\p{L}\p{N}])/iu;

const fold = (word: string) => word.normalize().replace(/[’‘]/g, "'").toLowerCase();
const wordCount = (word: string) => word.trim().split(/\s+/).filter(Boolean).length;
const firstWord = (word: string) => fold(word).split(/\s+/)[0] ?? '';

/**
 * The first rule a word breaks, or null. Without a slot only the rules that hold everywhere run;
 * with one, the slot rules (`{name}` only in and out; no reason on desk and hold; no time on hold).
 */
export function verdictWordIssue(word: string, slot?: VerdictWordSlot): string | null {
  const text = fold(word);
  if (word.length > VERDICT_WORD_MAX_CHARS) return 'Use at most 20 characters.';
  if (wordCount(word) > VERDICT_WORD_MAX_WORDS) return 'Use at most 4 words.';
  if (EMOJI.test(word)) return 'Use plain text, no emoji.';
  if (/[<>@]/.test(word) || URL_LIKE.test(word))
    return 'Use plain text, no links, handles or markup.';
  for (const match of word.matchAll(PLACEHOLDER)) {
    if (!KNOWN_PLACEHOLDERS.includes(match[1] ?? ''))
      return 'Only {name} and {lane} can be filled in.';
  }
  const bare = text.replace(PLACEHOLDER, ' ');
  if (/[{}]/.test(bare)) return 'Only {name} and {lane} can be filled in.';
  if (REFUSAL.test(bare)) return 'Say where to go, not that something was refused.';
  if (slot === undefined) return null;
  if (text.includes('{name}') && slot !== 'in' && slot !== 'out') {
    return 'Only the check-in and check-out words can use {name}.';
  }
  if (slot === 'desk' || slot === 'hold') {
    const allowed = DESK_PHRASE_ALLOWLIST.some((entry) => bare.trim() === entry);
    if (!allowed && REASON.test(bare)) return 'Do not name a reason on a desk or hold word.';
  }
  if (slot === 'hold' && TIME.test(bare)) return 'Do not put a time on a hold word.';
  return null;
}

/** The rules across slots: check-in must not read like the desk word. First issue, or null. */
export function verdictSetIssue(words: Partial<Record<VerdictWordSlot, string>>): string | null {
  const { in: checkIn, desk } = words;
  if (checkIn === undefined || desk === undefined) return null;
  if (fold(checkIn) === fold(desk) || firstWord(checkIn) === firstWord(desk)) {
    return 'The check-in word and the desk word must differ.';
  }
  return null;
}
