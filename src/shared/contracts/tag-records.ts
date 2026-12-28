import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

/**
 * Compact v1. Byte layout, signing and vectors are in
 * `src/shared/tag-record*.ts`; this file holds the wire shapes the other contracts reference:
 * `TagRead.record`, `TagWriteStarted.record`, the `B` native write record, roster keys and subject entries,
 * the batch `tag` item, the `choose` outcome and its follow-up, scan-row fields and two scanner settings.
 * A valid record means PassBook issued this content for a tag reporting this UID and chip family. It is
 * never shown as "verified" or "genuine", and never changes a tag's assurance level.
 */

/** A record body (header, 1 to 8 entries, 64-byte signature) is at most 137 bytes: 183 unpadded base64url characters. */
export const TAG_RECORD_B64_MAX = 183;
export const TagRecordBytesSchema = z
  .string()
  .min(118)
  .max(TAG_RECORD_B64_MAX)
  .regex(/^[A-Za-z0-9_-]+$/, 'A record is base64url.')
  .refine((value) => {
    const bytes = Math.floor((value.length * 3) / 4);
    if ((bytes - 81) % 7 !== 0) return false;
    switch (value.length % 4) {
      case 0:
        return true;
      case 2:
        return /[AQgw]$/.test(value);
      case 3:
        return /[AEIMQUYcgkosw048]$/.test(value);
      default:
        return false;
    }
  }, 'Use an unpadded compact v1 record.');

const Hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`));

/** What `start` returns: the signed bytes to write and the digest of the signed context and body (32 bytes, hex). */
export const TagRecordRefSchema = z.strictObject({ bytes: TagRecordBytesSchema, id: Hex(32) });
export type TagRecordRef = z.infer<typeof TagRecordRefSchema>;

/** `pending` until `complete` reads it back; a mismatch or abort makes it `revoked`; a rewrite makes the old one `superseded`. */
export const TagRecordStateSchema = z.enum(['pending', 'active', 'superseded', 'revoked']);
export type TagRecordState = z.infer<typeof TagRecordStateSchema>;

/** `sign` keys verify records; `seal` keys encrypt queue evidence. Neither signs or seals anything else. */
export const TagRecordKeyUseSchema = z.enum(['sign', 'seal']);

/** Most subjects (and ended subjects) one roster carries; it bounds the roster's memory on the device. */
export const TAG_ROSTER_MAX = 50_000;

/** A public key in the roster. `x` is the raw uncompressed P-256 point (65 bytes), base64url. */
export const RosterKeySchema = z.strictObject({
  kid: z.number().int().min(0).max(255),
  use: TagRecordKeyUseSchema,
  /** ECDSA P-256 for verification or ECDH P-256 for sealing. */
  alg: z.literal(1),
  /** First character `B` (byte 0x04), last character one whose low 2 bits are zero (65 bytes leave 2 spare bits). */
  x: z
    .string()
    .regex(
      /^B[A-Za-z0-9_-]{85}[AEIMQUYcgkosw048]$/,
      'A P-256 public key is 65 bytes of base64url, starting 04.',
    ),
});
export type RosterKey = z.infer<typeof RosterKeySchema>;

/**
 * A tag's subject in the offline roster, in a store apart from the code entries. `k` is
 * `SHA-256(0x01 || handle)[0..16]`, so no scanned text can produce one. `r` is the full contextual
 * record digest: an exact match, no deny list. `p` lists the passes the tag could open at Basic strength
 * in server rank order; `t` indexes the session's template list. No pass ids, names or labels.
 */
export const RosterSubjectSchema = z.strictObject({
  k: Hex(16),
  r: Hex(32),
  until: TimestampSchema,
  p: z.array(z.strictObject({ h: Hex(16), t: z.number().int().min(0).max(255) })).max(96),
});
export type RosterSubject = z.infer<typeof RosterSubjectSchema>;

/** Roster additions (`ScanRosterSchema`): verifiable keys, subject entries and the keys of ended ones. */
export const ScanRosterTagShape = {
  keys: z.array(RosterKeySchema).max(64).optional(),
  subjects: z.array(RosterSubjectSchema).max(TAG_ROSTER_MAX).optional(),
  subjectsEnded: z.array(Hex(16)).max(TAG_ROSTER_MAX).optional(),
};

/**
 * Queue evidence of an offline tag read. `sealed` is base64url of `0x01 (version) || sealKid (1 byte) ||
 * epk (65) || iv (12) || ciphertext`: ECDH, HKDF and AES-GCM to the org's `seal` key `sealKid`. The batch
 * item's `code` is `t:<recordId>` for a read with a record, else `t:-`. `entryHash` is the chosen pass entry;
 * null for a `record.bad` refusal and a staff `unverified` decision, which have no chosen entry but keep
 * their evidence.
 */
export const ScanBatchTagSchema = z.strictObject({
  sealed: z.string().min(1).max(4096),
  entryHash: Hex(16).nullable(),
});
/** The batch item `code` of a tag read (see `ScanBatchTagSchema`). */
export const TAG_BATCH_CODE_RE = /^t:(?:[0-9a-f]{64}|-)$/;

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

/** Test staff only. A choice is valid for one original tap and one check-in action. */
export const ScanTicketChoicesSchema = z
  .array(
    z.strictObject({
      seat: z.string().min(1).max(40),
      actionId: z.string().min(1).max(32),
      ticketProof: z.string().min(1).max(2048),
    }),
  )
  .min(2)
  .max(32)
  .optional();

/**
 * A `choose` outcome is a non-overridable `heads_up` with no action, so a client that does not know `choose`
 * shows a refusal, never `ok`. Candidates are indexed 0..n-1 in order. Used by `ScanOutcomeSchema`.
 */
export function refineChooseOutcome(
  o: {
    kind: string;
    overridable: boolean;
    action?: unknown;
    reason?: unknown;
    tickets?: unknown;
    card?: unknown;
    tag?: unknown;
    display?: unknown;
    replay?: boolean;
    choose?: { candidates: { index: number }[] } | null;
  },
  ctx: { addIssue: (issue: { code: 'custom'; message: string; path?: string[] }) => void },
): void {
  if (
    o.tickets &&
    (o.kind !== 'refused' ||
      o.reason !== 'ambiguous' ||
      o.card ||
      o.display ||
      o.action ||
      o.overridable ||
      o.replay ||
      o.tag ||
      o.choose)
  )
    ctx.addIssue({
      code: 'custom',
      path: ['tickets'],
      message: 'Ticket choices require a bare ambiguous refusal.',
    });
  if (o.choose == null) return;
  if (o.kind !== 'heads_up' || o.overridable || o.action != null || !o.reason)
    ctx.addIssue({
      code: 'custom',
      path: ['choose'],
      message: 'A choose outcome is a non-overridable heads_up with a reason and no action.',
    });
  if (!o.choose.candidates.every((c, i) => c.index === i))
    ctx.addIssue({
      code: 'custom',
      path: ['choose', 'candidates'],
      message: 'Candidates are indexed 0..n-1 in order.',
    });
}

/** The follow-up names the `choose` scan and one candidate index; auto-commit sends `choice: 0`. It never carries `passId`. */
export const ScanChooseFollowShape = {
  chooseOf: IdSchema.optional(),
  choice: z.number().int().min(0).max(7).optional(),
};
export const chooseFollowComplete = (v: {
  chooseOf?: unknown;
  choice?: unknown;
  passId?: unknown;
}): boolean =>
  (v.chooseOf === undefined) === (v.choice === undefined) &&
  (v.chooseOf === undefined || v.passId === undefined);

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
