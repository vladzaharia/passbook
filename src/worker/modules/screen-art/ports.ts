import type {
  ScreenArt,
  ScreenArtFocus,
  ScreenArtKind,
} from '../../../shared/contracts/screen-art.ts';
import type { TenantPassWrite } from '../passes/http.ts';

/** Who an upload is recorded under. */
export interface ScreenArtActor {
  type: 'user' | 'api_key';
  id: string;
  keyName?: string;
}

/**
 * The Images binding as the art store uses it. Errors are the binding's own (an object with a numeric
 * `code`); the pipeline classifies them. SA1 implements it over `env.IMAGES`. `info().format` is the
 * MIME type (`image/jpeg`, `image/png`, `image/webp`), compared with the sniffed one.
 */
export interface ScreenArtImages {
  info(
    bytes: Uint8Array,
  ): Promise<{ width: number; height: number; format: string; animated?: boolean }>;
  toWebp(bytes: Uint8Array, options: { maxSide: number; quality: number }): Promise<Uint8Array>;
  /** PNG re-encode that scales down only (marks). */
  toPng(bytes: Uint8Array, options: { maxSide: number }): Promise<Uint8Array>;
}

export interface NewScreenArtRow {
  id: string;
  orgId: string;
  sha: string;
  /** Sha of the uploaded bytes (the stored `sha` is the encoded output's). */
  inputSha: string;
  r2Key: string;
  kind: ScreenArtKind;
  contentType: 'image/png' | 'image/webp';
  width: number;
  height: number;
  bytes: number;
  name: string;
  focus: ScreenArtFocus;
  createdBy: ScreenArtActor;
  createdAt: number;
}

/** What SA1's repo and R2 adapter provide. Every call is org-scoped. */
export interface ScreenArtStore {
  /** Active rows of a kind (the count the quota pre-read uses). */
  countActive(orgId: string, kind: ScreenArtKind): Promise<number>;
  /** The org's row whose output sha or input sha is any of `shas`, with this kind, whatever its status. */
  findBySha(orgId: string, kind: ScreenArtKind, shas: readonly string[]): Promise<ScreenArt | null>;
  /** Any of `shas` (output or input) is blocked in this org (exact bytes quarantined there); never across orgs. */
  isBlocked(orgId: string, shas: readonly string[]): Promise<boolean>;
  /** The object key of a row; the one place the key shape lives. */
  artKey(orgId: string, id: string, kind: ScreenArtKind): string;
  /** Upserts the reconcile marker; always before an R2 put. */
  markReconcile(orgId: string): Promise<void>;
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  /**
   * Inserts only while the org's active count of the kind is under `cap`, and writes `audit` (action
   * `screen_art.upload`: actorType and actorId from the actor, detail from the record) in the same
   * `db.batch`, so a stored row always has its audit and a failed audit stores nothing. The audit is
   * written only when the row is. `lost`: zero rows written.
   * `exists`: the (org, sha, kind) unique index fired, so the same bytes were stored meanwhile; the
   * adapter classifies that conflict and rethrows any other error.
   */
  insertCapped(
    row: NewScreenArtRow,
    cap: number,
    audit: ScreenArtUploadRecord,
    /** The writer's proof: the grant is built from it. The in-memory fake ignores it. */
    authority?: TenantPassWrite,
  ): Promise<{ status: 'inserted'; art: ScreenArt } | { status: 'lost' } | { status: 'exists' }>;
  /** Active rows among `shas`, for reference checks. */
  activeBySha(
    orgId: string,
    shas: readonly string[],
  ): Promise<{ sha: string; kind: ScreenArtKind }[]>;
}

/** What an upload leaves behind: the audit record's fields. No name, no key name, no address. */
export interface ScreenArtUploadRecord {
  orgId: string;
  actor: ScreenArtActor;
  kind: ScreenArtKind;
  sha: string;
  inputSha: string;
  width: number;
  height: number;
  bytes: number;
}

/** Side effects after the row is stored, wired by SA1. Never run for a refusal, a dedupe or a lost race. */
export interface ScreenArtUploadHooks {
  /** API-key uploads only: the admins' mail, at most once per key per org per day (`claim`). Best effort. */
  noticeKeyUpload(record: ScreenArtUploadRecord): Promise<void>;
}
