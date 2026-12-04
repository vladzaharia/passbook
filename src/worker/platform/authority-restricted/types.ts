/** What one area contributes: its restricted tables, and the purposes that may only insert. */
export interface RestrictedEntries {
  restricted?: Readonly<Record<string, readonly string[]>>;
  insertOnly?: Readonly<Record<string, readonly string[]>>;
  /** table -> column -> the only purposes that may set the column in an update or an upsert's conflict update. */
  columns?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
}
