import type { PrintFace, PrintTurn } from '../../../shared/contracts/prints.ts';

/** Printed-ticket PDFs in R2. They hold the print code, so they are read only through an authorized route. */
/** Every PDF of one print lives under this prefix, so a void clears it in one list. */
export const printPrefix = (orgId: string, passId: string, printId: string): string =>
  `prints/${orgId}/${passId}/${printId}/`;
/** A holder's PDF is drawn on a home sheet, staff's at the exact page; each face and turn has its own object. */
export const pdfKey = (
  orgId: string,
  passId: string,
  printId: string,
  audience: 'holder' | 'staff' = 'staff',
  face: PrintFace = 'all',
  turn: PrintTurn = 0,
  /** A spec design's id and version: another design or version is another object. */
  design?: { id: string; version: string },
): string =>
  `${printPrefix(orgId, passId, printId)}${audience}.${face}.${turn}${design ? `.${design.id}-${design.version}` : ''}.pdf`;
/** A bulk job's outputs share a prefix: its parts and its status, so a drop or a sweep clears them in one list. */
export const bulkPrefix = (orgId: string, jobId: string): string =>
  `prints/${orgId}/bulk/${jobId}/`;
export const bulkKey = (orgId: string, jobId: string): string =>
  `${bulkPrefix(orgId, jobId)}status.json`;
export const bulkPartKey = (orgId: string, jobId: string, part: number): string =>
  `${bulkPrefix(orgId, jobId)}part-${part}.pdf`;

/** A cached PDF is good while the pass is at the version it was drawn from and the drawing inputs match. */
export async function cachedPdf(
  bucket: R2Bucket,
  key: string,
  passVersion: number,
  fingerprint: string,
): Promise<R2ObjectBody | null> {
  const object = await bucket.get(key);
  if (!object) return null;
  const meta = object.customMetadata ?? {};
  if (meta.passVersion !== String(passVersion) || meta.fingerprint !== fingerprint) {
    await object.body.cancel();
    return null;
  }
  return object;
}

export async function putPdf(
  bucket: R2Bucket,
  key: string,
  bytes: Uint8Array,
  meta: { passVersion?: number; fingerprint?: string } = {},
): Promise<void> {
  await bucket.put(key, bytes, {
    httpMetadata: { contentType: 'application/pdf' },
    customMetadata: {
      ...(meta.passVersion === undefined ? {} : { passVersion: String(meta.passVersion) }),
      ...(meta.fingerprint === undefined ? {} : { fingerprint: meta.fingerprint }),
    },
  });
}

/** Deletes every object under `prefix`, except those `keep` names and, with `upTo`, those stored after it (ms). */
async function deletePrefix(
  bucket: R2Bucket,
  prefix: string,
  keep?: (key: string) => boolean,
  upTo?: number,
) {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
    const keys = page.objects
      .filter((o) => upTo === undefined || o.uploaded.getTime() <= upTo)
      .map((o) => o.key)
      .filter((k) => !keep?.(k));
    if (keys.length > 0) await bucket.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

/** Deletes every PDF of a pass (all prints). */
export const deletePassPdfs = (bucket: R2Bucket, orgId: string, passId: string, upTo?: number) =>
  deletePrefix(bucket, `prints/${orgId}/${passId}/`, undefined, upTo);

/** Deletes every PDF of one print: each face, turn and audience. */
export const deletePrintPdfs = (
  bucket: R2Bucket,
  orgId: string,
  passId: string,
  printId: string,
  upTo?: number,
) => deletePrefix(bucket, printPrefix(orgId, passId, printId), undefined, upTo);

const MARKER = 'bulk-';
/** A one-line object under the pass's prefix naming a bulk job that holds the pass, so a drop can find it. */
export const bulkMarkerKey = (orgId: string, passId: string, jobId: string): string =>
  `prints/${orgId}/${passId}/${MARKER}${jobId}`;

/**
 * Deletes every bulk output that holds this pass (the job prefix but its status), found by its markers. The status stays (a job still
 * pending renders without the pass and counts it skipped; a ready one answers 404 for the file).
 */
export async function deleteBulkOfPass(
  bucket: R2Bucket,
  orgId: string,
  passId: string,
  upTo?: number,
) {
  const prefix = `prints/${orgId}/${passId}/${MARKER}`;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
    const old = page.objects.filter((o) => upTo === undefined || o.uploaded.getTime() <= upTo);
    for (const o of old) {
      const status = bulkKey(orgId, o.key.slice(prefix.length));
      await deletePrefix(
        bucket,
        bulkPrefix(orgId, o.key.slice(prefix.length)),
        (k) => k === status,
      );
    }
    if (old.length > 0) await bucket.delete(old.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
