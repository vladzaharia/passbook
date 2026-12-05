/** The refs this connection's live, active, unflagged passes are linked to; connectors never see D1. */
export interface ConnectionLinkedPort {
  /** Up to `limit` linked refs sorted after `after` ('' for the first page). */
  refs(after: string, limit: number): Promise<string[]>;
  /**
   * Up to `limit` linked refs sorted after `after` that no applied record has stamped since `since`:
   * not synced at or after it, not in error, not bound at or after it.
   */
  unseen(after: string, limit: number, since: number): Promise<string[]>;
  /** Linked passes, those stamped at or after `since`, and the unseen ones (as in `unseen`). */
  counts(since: number): Promise<{ linked: number; seen: number; unseen: number }>;
}
