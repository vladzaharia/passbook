import type { TagJobErrorCode } from '../contracts/nfc-tag-jobs-core.ts';

/** Words for the keying codes of a tag job (`blank-keying.md` §3). */
export const TAG_KEY_COPY: Partial<Record<TagJobErrorCode, string>> = {
  TAG_NOT_KEYED: 'Key this tag first.',
  TAG_KEYSET_REQUIRED: 'Pick a keyset for keying.',
  TAG_DEVICE_CANNOT_KEY: 'Update the app on this device to key TrueTags.',
  TAG_KEY_LIVE_ONLY: 'Switch to live mode to key tags.',
  TAG_KEY_CAP_REACHED:
    'This device has keyed its limit for today. Try tomorrow or use another device.',
};

/** The Key tags dialog line: the transcript is visible to the reader. */
export const KEY_TAGS_NOTE = "The device and its reader see this tag's keys.";

/** A hold the shell would not act on: not a lost tag. */
export const KEY_HOLD_REFUSED_COPY = "Couldn't check this write. Try again.";
/** The device and the server counted different tags for the job. */
export const KEY_COUNT_MISMATCH_COPY = "The count doesn't match. Check this job in the Console.";
/** The tag in the field is not the one the hold started with. */
export const KEY_HOLD_UID_MISMATCH_COPY = 'Different tag. Tap the one you started with.';
/** The hold outlived its window. */
export const KEY_HOLD_EXPIRED_COPY = 'Took too long. Try again.';
/** The device's state while a key job holds it. */
export const KEY_DEVICE_STATE = 'Keying tags';
const HOLD_REFUSED = KEY_HOLD_REFUSED_COPY;

/** The other codes a `key` job can stop on: the tag's own refusals and the job's. */
const KEY_JOB_COPY: Record<string, string> = {
  TAG_NOT_BLANK: 'This tag is already set up elsewhere.',
  TAG_KNOWN: 'This tag is already yours.',
  TAG_JOB_TAG_RETRIES: 'Three tries on this tag. It may be locked; use another one.',
  HOLD_UNVERIFIED: HOLD_REFUSED,
  HOLD_UID_MISMATCH: KEY_HOLD_UID_MISMATCH_COPY,
  HOLD_INTENT_MISMATCH: HOLD_REFUSED,
  HOLD_EXPIRED: KEY_HOLD_EXPIRED_COPY,
  SESSION_NOT_READ: HOLD_REFUSED,
  TAG_JOB_MISMATCH: "This is not the job's tag.",
};

/** The words for a code a `key` job stopped on; null for a code with none here. */
export const keyErrorCopy = (code: string): string | null =>
  (TAG_KEY_COPY as Record<string, string | undefined>)[code] ?? KEY_JOB_COPY[code] ?? null;

/** The overlay of a `key` job: `n` is the tag being keyed, `m` the job's count. */
export const keyProgressLabel = (n: number, m: number): string => `Keying ${n} of ${m}`;
/** A key job ended: `n` tags keyed. */
export const keyDoneLabel = (n: number): string => `${n} ${n === 1 ? 'tag' : 'tags'} keyed`;
export const KEY_HOLD_LABEL = 'Keep holding';
/** Cancel pressed while a tag is held: this one finishes first. */
export const KEY_ENDING_LABEL = 'Finishing this tag';
/** After the script on a reader that does not re-deliver a tag still in the field (Android built-in, USB). */
export const KEY_LIFT_LABEL = 'Lift and tap again';
