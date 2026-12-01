import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

/**
 * On-tag records (design `work/tag-records/design.md`). Byte layout, signing and vectors are in
 * `src/shared/tag-record*.ts`; this file holds the wire shapes the other contracts reference:
 * `TagRead.record`, `TagWriteStarted.record`, the `B` native write record, roster keys and subject entries,
 * the batch `tag` item, the `choose` outcome and its follow-up, scan-row fields and two scanner settings.
 * A valid record means PassBook issued this content for a tag reporting this UID and chip family. It is
 * never shown as "verified" or "genuine", and never changes a tag's assurance level.
 */

/** A record body (header, 1 to 8 handles, 64-byte signature) is at most 137 bytes: 184 base64url characters. */
export const TAG_RECORD_B64_MAX = 200;
export const TagRecordBytesSchema = z
  .string()
  .min(1)
  .max(TAG_RECORD_B64_MAX)
  .regex(/^[A-Za-z0-9_-]+$/, 'A record is base64url.');

const Hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`));

/** What `start` returns: the signed bytes to write and their record id (16 bytes, hex). */
export const TagRecordRefSchema = z.strictObject({ bytes: TagRecordBytesSchema, id: Hex(16) });
export type TagRecordRef = z.infer<typeof TagRecordRefSchema>;

/** `pending` until `complete` reads it back; a mismatch or abort makes it `revoked`; a rewrite makes the old one `superseded`. */
export const TagRecordStateSchema = z.enum(['pending', 'active', 'superseded', 'revoked']);
export type TagRecordState = z.infer<typeof TagRecordStateSchema>;

/** `sign` keys verify records; `seal` keys encrypt queue evidence. Neither signs or seals anything else. */
export const TagRecordKeyUseSchema = z.enum(['sign', 'seal']);

/** A public key in the roster. `x` is the raw uncompressed P-256 point (65 bytes), base64url. */
export const RosterKeySchema = z.strictObject({
  kid: z.number().int().min(0).max(255),
  use: TagRecordKeyUseSchema,
  /** 1 = ECDSA P-256 / SHA-256 (the only one implemented), 2 = Ed25519 (reserved). */
  alg: z.number().int().min(1).max(2),
  x: z.string().regex(/^[A-Za-z0-9_-]{87}$/, 'A P-256 public key is 65 bytes of base64url.'),
});
export type RosterKey = z.infer<typeof RosterKeySchema>;

/**
 * A tag's subject in the offline roster, in a store apart from the code entries. `k` is
 * `SHA-256(0x01 || handle)[0..16]`, so no scanned text can produce one. `r` is the first 8 bytes of the
 * active record id: an exact match, no deny list. `p` lists the passes the tag could open at Basic strength
 * in server rank order; `t` indexes the session's template list. No pass ids, names or labels.
 */
export const RosterSubjectSchema = z.strictObject({
  k: Hex(16),
  r: Hex(8),
  until: TimestampSchema,
  p: z.array(z.strictObject({ h: Hex(16), t: z.number().int().min(0).max(255) })).max(8),
});
export type RosterSubject = z.infer<typeof RosterSubjectSchema>;

/** Roster additions (`ScanRosterSchema`): verifiable keys, subject entries and the keys of ended ones. */
export const ScanRosterTagShape = {
  keys: z.array(RosterKeySchema).max(64).optional(),
  subjects: z.array(RosterSubjectSchema).optional(),
  subjectsEnded: z.array(Hex(16)).optional(),
};

/** Queue evidence of an offline tag read: sealed (ECDH, HKDF, AES-GCM) to the org's `seal` key; `entryHash` is the chosen pass entry. */
export const ScanBatchTagSchema = z.strictObject({
  sealed: z.string().min(1).max(4096),
  entryHash: Hex(16),
});

/** The strength a tag decision was made at. An offline Secure tag is `basic`; it is never raised later. */
export const DecidedLevelSchema = z.enum(['basic', 'secure']);
/** The deferred SUN check of an offline 424 read, at reconcile. */
export const SunCheckSchema = z.enum(['verified', 'replayed', 'bad', 'missing']);
/** Fields a scan row gains. */
export const ScanRecordTagShape = {
  decidedLevel: DecidedLevelSchema.nullable().optional(),
  sunCheck: SunCheckSchema.nullable().optional(),
};

/**
 * The online answer when 2 or more of a tag's passes would admit and `tags.chooseSeconds` is above 0: a
 * single-use follow-up to the tap. Candidates are template names by index; pass ids never reach a Door.
 */
export const ScanChooseSchema = z.strictObject({
  kind: z.literal('choose'),
  scanId: IdSchema,
  candidates: z
    .array(
      z.strictObject({ index: z.number().int().min(0).max(7), templateName: z.string().max(80) }),
    )
    .min(2)
    .max(8),
  autoPickAt: TimestampSchema,
});
export type ScanChoose = z.infer<typeof ScanChooseSchema>;

/** The follow-up names the `choose` scan and one candidate index; auto-commit sends `choice: 0`. */
export const ScanChooseFollowShape = {
  chooseOf: IdSchema.optional(),
  choice: z.number().int().min(0).max(7).optional(),
};
export const chooseFollowComplete = (v: { chooseOf?: unknown; choice?: unknown }): boolean =>
  (v.chooseOf === undefined) === (v.choice === undefined);

/** Seconds before the first candidate commits; `0` keeps the first-pass pick with no chooser. Absent: 5. */
export const TagChooseSecondsSchema = z.union([
  z.literal(0),
  z.literal(3),
  z.literal(5),
  z.literal(10),
]);
export const TAG_CHOOSE_SECONDS_DEFAULT = 5;
/** How old the roster may be for a door to use records offline, in minutes: 30, 2 h, 8 h or 24 h. Absent: 2 h. */
export const TagRecordMaxAgeSchema = z.union([
  z.literal(30),
  z.literal(120),
  z.literal(480),
  z.literal(1440),
]);
export const TAG_RECORD_MAX_AGE_DEFAULT = 120;
