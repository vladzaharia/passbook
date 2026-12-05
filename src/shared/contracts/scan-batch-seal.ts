import { z } from 'zod';

/** A code sealed to the device's server-held key (`offlineSeal` on the session); base64 throughout. */
export const ScanBatchSealSchema = z.object({
  kid: z.string().min(1).max(64).describe('Id of the seal key the code was sealed to.'),
  epk: z
    .string()
    .min(1)
    .max(128)
    .describe("The door's ephemeral P-256 public key, raw uncompressed (65 bytes)."),
  iv: z.string().min(1).max(32).describe('AES-GCM iv (12 bytes).'),
  // 1024 characters of UTF-8 are at most 4096 bytes; with the tag and base64 that is under 5600.
  ct: z.string().min(1).max(5600).describe('AES-GCM ciphertext of the code, with its tag.'),
});

/** The device's seal key while offline is on. */
export const OfflineSealKeySchema = z.object({
  kid: z.string().describe('Id of the seal key.'),
  spki: z.string().describe('The key, P-256 SPKI DER, base64.'),
});

/** A batch item carries `code` (for a `tag` item `t:<recordId>`, `t:-` when none) or `sealed`, never both. */
export const codeXorSealed = (i: { code?: string | undefined; sealed?: unknown }) =>
  (i.code === undefined) !== (i.sealed === undefined);
export const CODE_XOR_SEALED = {
  path: ['sealed'],
  message: 'An item carries exactly one of code and sealed.',
};
