import { SCAN_HEADS_UP_REASONS, SCAN_REFUSED_REASONS } from './contracts/scan-reasons.ts';

/**
 * The guardrails on a customer verdict word, the same in Console and the API (Marquee 05 §4.3).
 * Pure: a zod refine calls it. Each issue is one sentence. English only; a word in another
 * language gets no blocklist coverage and is admin-attested.
 */

export const VERDICT_WORD_SLOTS = ['in', 'out', 'value', 'hold', 'desk'] as const;
export type VerdictWordSlot = (typeof VERDICT_WORD_SLOTS)[number];

export const VERDICT_WORD_MAX_CHARS = 20;
/** A session line (welcome, refused) is longer than a slot word. */
export const VERDICT_LINE_MAX_CHARS = 40;
export const VERDICT_WORD_MAX_WORDS = 4;

/**
 * Words that tell a guest they were refused. One list for the customer word lint and the template
 * save check (`scan-display/validate-rules.ts`). Whole word, case- and accent-folded.
 */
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
  'voided',
  'not valid',
  'already',
  'refunded',
  'cancelled',
  'canceled',
] as const;

/** Each scan reason as a phrase ("no balance"): a word that names one tells the queue why. */
const REASON_PHRASES = [...SCAN_REFUSED_REASONS, ...SCAN_HEADS_UP_REASONS]
  .map((reason) => reason.replaceAll('_', ' '))
  .filter((reason) => !['live pass', 'test pass'].includes(reason));

/** A desk or hold word may not name why: that would tell the queue about the holder. */
export const REASON_WORDS = [
  ...REASON_PHRASES,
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
  new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${list.map((word) => word.replaceAll(' ', '\\s+')).join('|')})s?(?![\\p{L}\\p{N}])`,
    'iu',
  );
const REFUSAL = phrase(REFUSAL_WORDS);
const REASON = phrase(REASON_WORDS);
const TIME = /\d|(?<![\p{L}\p{N}])(?:since|ago|until|minutes?|mins?|seconds?)(?![\p{L}\p{N}])/iu;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200d|\ufe0f/u;
const URL_LIKE =
  /https?:|www\.|(?<![\p{L}\p{N}])[\p{L}\p{N}-]+\.(?:com|net|org|io|app|mobile|im|co|dev)(?![\p{L}\p{N}])/iu;

/** Look-alike letters from Cyrillic and Greek, folded to the Latin letter they imitate. */
const CONFUSABLES: Record<string, string> = {
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'y',
  х: 'x',
  і: 'i',
  ј: 'j',
  ѕ: 's',
  һ: 'h',
  к: 'k',
  м: 'm',
  т: 't',
  в: 'b',
  н: 'h',
  α: 'a',
  β: 'b',
  ε: 'e',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  η: 'n',
  μ: 'u',
  ı: 'i',
  ɡ: 'g',
  ǀ: 'l',
  ⅼ: 'l',
};
const CONFUSABLE = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`, 'gu');

/**
 * Case, accent, width and look-alike folding, so "Dеnied" (Cyrillic е), "Ｄｅｎｉｅｄ" and "Dénied"
 * read as the word they imitate. English only, like the rest of the lint.
 */
export const fold = (word: string) =>
  word
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/gu, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘`´]/gu, "'")
    .replace(CONFUSABLE, (char) => CONFUSABLES[char] ?? char);

/** Whole-word match on the shared refusal list: a verdict word in a name or a line. */
export const hasRefusalWord = (text: string): boolean => REFUSAL.test(fold(text));
const wordCount = (word: string) => word.trim().split(/\s+/).filter(Boolean).length;
const firstWord = (word: string) => fold(word).split(/\s+/)[0] ?? '';

/**
 * The first rule a word breaks, or null. Without a slot only the rules that hold everywhere run;
 * with one, the slot rules (`{name}` only in and out; no reason on desk and hold; no time on hold).
 */
export function verdictWordIssue(word: string, slot?: VerdictWordSlot): string | null {
  return issueOf(word, slot, VERDICT_WORD_MAX_CHARS, VERDICT_WORD_MAX_WORDS);
}

/** The same rules for a longer line (the sub line under a word, a legacy `refusedLine`): 8 words. */
export function verdictLineIssue(
  line: string,
  slot?: VerdictWordSlot,
  maxChars = 32,
): string | null {
  return issueOf(line, slot, maxChars, 8);
}

/**
 * What a screen draws for a stored word: the word while it still passes the lint, else the
 * default. A stored word is never rewritten when the lint tightens; only the render falls back.
 */
export function usableVerdictWord(
  word: string | undefined,
  slot: VerdictWordSlot,
  fallback: string,
): string {
  return word !== undefined && verdictWordIssue(word, slot) === null ? word : fallback;
}

function issueOf(
  word: string,
  slot: VerdictWordSlot | undefined,
  maxChars: number,
  maxWords: number,
): string | null {
  const text = fold(word);
  if (word.length > maxChars) return `Use at most ${maxChars} characters.`;
  if (wordCount(word) > maxWords) return `Use at most ${maxWords} words.`;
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
