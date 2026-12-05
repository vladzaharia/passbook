import type { TagJobErrorCode } from '../contracts/nfc-tag-jobs-core.ts';

/** Words for the keying codes of a tag job (`blank-keying.md` §3). */
export const TAG_KEY_COPY: Partial<Record<TagJobErrorCode, string>> = {
  TAG_NOT_KEYED: 'Key this tag first.',
  TAG_KEYSET_REQUIRED: 'Pick a keyset for keying.',
  TAG_DEVICE_CANNOT_KEY: 'Update the app on this device to key Secure tags.',
  TAG_KEY_LIVE_ONLY: 'Switch to live mode to key tags.',
  TAG_KEY_CAP_REACHED:
    'This device has keyed its limit for today. Try tomorrow or use another device.',
};

/** The Key tags dialog line: the transcript is visible to the reader. */
export const KEY_TAGS_NOTE = "The device and its reader see this tag's keys.";
