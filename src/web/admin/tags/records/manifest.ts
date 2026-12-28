import { z } from 'zod';
import {
  RecordRevisionSchema,
  RecordSnapshotSchema,
  RecordTrustProposalSchema,
} from '@/shared/contracts/credential-offline.ts';
import {
  type RecordIssueRequest,
  RecordIssueRequestSchema,
  RecordIssueResultSchema,
} from '@/shared/contracts/record-issue.ts';
import { UuidV7Schema } from '@/shared/contracts/scan-base.ts';
import { bytesToHex } from '@/shared/tag-record.ts';
import { api } from '@/web/lib/api.ts';
import { getMode } from '@/web/lib/mode.ts';

const proposal = z.union([RecordTrustProposalSchema, RecordSnapshotSchema]);
const pending = RecordRevisionSchema.extend({
  id: UuidV7Schema,
  state: z.enum(['pending', 'approved']),
});
const handoff = z.strictObject({ revision: pending, proposal });
const fileData = z.union([proposal, handoff, RecordIssueRequestSchema]);
type Proposal = z.infer<typeof proposal>;
export type PolicyFile = { proposal: Proposal; digest: string; revision?: z.infer<typeof pending> };
export type Manifest = PolicyFile | { issue: RecordIssueRequest };
export type Result =
  | { state: 'signed'; recordId: string; jobId: string }
  | { state: 'pending' | 'approved' | 'compromised'; file?: string };
const base = '/api/v1/nfc/record-catalogs';
export const MAX_FILE_BYTES = 512 * 1024;
export const INVALID_FILE = 'Check the file and select it again.';

async function fingerprint(data: Proposal) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function readManifest(orgId: string, file: File): Promise<Manifest> {
  if (file.size > MAX_FILE_BYTES || file.size === 0) throw new Error(INVALID_FILE);
  const raw: unknown = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  const result = fileData.safeParse(raw);
  if (!result.success) throw new Error(INVALID_FILE);
  const data = result.data;
  const body = 'proposal' in data ? data.proposal : data;
  if (body.scope.orgId !== orgId) throw new Error(INVALID_FILE);
  if ('jobId' in body) return { issue: body };
  const digest = await fingerprint(body);
  if ('revision' in data) {
    if (
      data.revision.digest !== digest ||
      (data.revision.state === 'approved' && 'catalogs' in body)
    )
      throw new Error(INVALID_FILE);
    return { proposal: body, digest, revision: data.revision };
  }
  return { proposal: body, digest };
}

export function taskOf(data: Manifest) {
  if ('issue' in data) return 'Sign record';
  if (data.revision?.state === 'approved') return 'Block keys';
  if (data.revision) return 'catalogs' in data.proposal ? 'Approve catalog' : 'Approve keys';
  return 'catalogs' in data.proposal ? 'Submit catalog' : 'Submit keys';
}

// Only a server-verified revision reaches a second administrator. Never export batch details.
export async function submitManifest(
  orgId: string,
  data: Manifest,
  signal: AbortSignal,
): Promise<Result> {
  if (
    signal.aborted ||
    getMode() !== 'test' ||
    ('issue' in data ? data.issue : data.proposal).scope.orgId !== orgId
  )
    throw new Error('Reopen the Test organization and choose the file again.');
  if ('issue' in data) {
    const { recordId } = await api.post(`${base}/issue`, RecordIssueResultSchema, data.issue, {
      signal,
    });
    return { state: 'signed', recordId, jobId: data.issue.jobId };
  }
  const { proposal, digest, revision } = data;
  const keys = !('catalogs' in proposal);
  const block = revision?.state === 'approved';
  const path = keys ? `${base}/trust` : base;
  const result = revision
    ? await api.post(
        `${path}/${revision.id}/${block ? 'compromise' : 'approve'}`,
        RecordRevisionSchema,
        { orgId, digest },
        { signal },
      )
    : await api.post(path, RecordRevisionSchema, proposal, { signal });
  const state = block ? 'compromised' : revision ? 'approved' : 'pending';
  if (
    result.state !== state ||
    result.digest !== digest ||
    !UuidV7Schema.safeParse(result.id).success ||
    (revision && result.id !== revision.id)
  )
    throw new Error('Check the issuer status before continuing.');
  return state === 'pending' || (state === 'approved' && keys)
    ? { state, file: JSON.stringify({ revision: result, proposal }, null, 2) }
    : { state };
}
