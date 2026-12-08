import type { SessionAuth } from '../../platform/auth.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** Who acts and where: a signed-in person in one org's Test mode. */
export interface PracticeScope {
  ctx: ServiceContext;
  auth: SessionAuth;
  orgId: string;
  /** The lesson the call is for; set by the kit routes, absent on org-wide routes. */
  lessonId?: string;
}

/** What `verify` finds: the entity exists in this org's Test mode, and when and by whom it was made. */
export interface PracticeEntity {
  createdAt: number;
  /** The person who made it; null when no signed-in person did (a key, the system, a deleted user). */
  createdBy: string | null;
}

/**
 * One practice kind (`kinds/<kind>.ts`). Both calls go through the owning module's service, never its repo.
 * `verify` throws `NotFoundError` for a missing entity, another org's, or a Live one. `discard` is idempotent.
 */
export interface PracticeKind {
  /** What the person sees in a list: a short noun. */
  label: string;
  verify(scope: PracticeScope, id: string): Promise<PracticeEntity>;
  discard(scope: PracticeScope, id: string): Promise<void>;
  /** Discards what the person made without marking it (a mark that failed), and returns how many; optional. */
  sweep?(scope: PracticeScope): Promise<{ discarded: number; failed: number }>;
}

/** One kit piece builder (`kit/<piece>.ts`); `piece` is the full key, for example `pass:alex`. */
export interface KitBuilder {
  /** One entity serves the whole org (Sam, Scan as Admin): no registry row, no rate-limit slot. Build is idempotent unless `destructive`. */
  shared?: true;
  /** Build runs on every kit call and deletes the caller's earlier work, so it is not idempotent and must guard its own effects (`staff:fresh`). */
  destructive?: true;
  build(scope: PracticeScope, piece: string): Promise<{ kind: string; id: string }>;
}
