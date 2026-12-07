import type {
  ScreenArt,
  ScreenArtFocus,
  ScreenArtKind,
} from '../../../shared/contracts/screen-art.ts';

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
}

export interface NewScreenArtRow {
  id: string;
  orgId: string;
  sha: string;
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
  /** The org's row with this sha and kind, whatever its status. */
  findBySha(orgId: string, kind: ScreenArtKind, sha: string): Promise<ScreenArt | null>;
  /** Platform block on a sha (quarantine of the same bytes anywhere). */
  isBlocked(sha: string): Promise<boolean>;
  /** The object key of a row; the one place the key shape lives. */
  artKey(orgId: string, id: string): string;
  /** Upserts the reconcile marker; always before an R2 put. */
  markReconcile(orgId: string): Promise<void>;
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  /**
   * Inserts only while the org's active count of the kind is under `cap`. `lost`: zero rows written.
   * `exists`: the (org, sha, kind) unique index fired, so the same bytes were stored meanwhile; the
   * adapter classifies that conflict and rethrows any other error.
   */
  insertCapped(
    row: NewScreenArtRow,
    cap: number,
  ): Promise<{ status: 'inserted'; art: ScreenArt } | { status: 'lost' } | { status: 'exists' }>;
  /** Active rows among `shas`, for reference checks. */
  activeBySha(
    orgId: string,
    shas: readonly string[],
  ): Promise<{ sha: string; kind: ScreenArtKind }[]>;
}
