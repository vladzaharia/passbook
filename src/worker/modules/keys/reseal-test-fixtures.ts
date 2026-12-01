/** Database wrappers for the keys.reseal tests: a writer in between, an interruption, a refused row. */

/**
 * `db` whose write batches (every one after the start's count batch) first run `before` with their
 * number: a concurrent writer, or a throw for an interrupted run.
 */
export function interceptBatch(db: D1Database, before: (n: number) => Promise<void>): D1Database {
  let seen = 0;
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (++seen >= 2) await before(seen);
          return target.batch(statements);
        };
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** `db` whose batches throw whenever they carry a credentials update for `pk`: a write that always fails. */
export function refuseRow(db: D1Database, pk: string): D1Database {
  const refused = new WeakSet<D1PreparedStatement>();
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'prepare')
        return (sql: string) => {
          const prepared = target.prepare(sql);
          if (!sql.startsWith('UPDATE credentials')) return prepared;
          return new Proxy(prepared, {
            get(p, key) {
              if (key !== 'bind') {
                const value = Reflect.get(p, key);
                return typeof value === 'function' ? value.bind(p) : value;
              }
              return (...args: unknown[]) => {
                const bound = p.bind(...args);
                if (args.includes(pk)) refused.add(bound);
                return bound;
              };
            },
          });
        };
      if (prop === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (statements.some((s) => refused.has(s))) throw new Error('refused: SQLITE_CONSTRAINT');
          return target.batch(statements);
        };
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
