/* Test-only: run a mutation on the real database just before a tagged single statement executes. */
/** Runs `mutate` once, just before the first `run()`, `all()` or `batch()` of a statement holding `tag`. */
export async function beforeRun<T>(
  env: { DB: D1Database },
  tag: string,
  mutate: (db: D1Database) => Promise<unknown>,
  call: () => Promise<T>,
): Promise<{ result: T; fired: boolean }> {
  const original = env.DB;
  let fired = false;
  const tagged = new Map<object, D1PreparedStatement>();
  env.DB = new Proxy(original, {
    get(target, property) {
      if (property === 'prepare')
        return (sql: string) => {
          const inner = target.prepare(sql);
          return new Proxy(inner, {
            get(statement, member) {
              if (member === 'bind')
                return (...values: unknown[]) => {
                  const bound = statement.bind(...values);
                  const proxy: D1PreparedStatement = new Proxy(bound, {
                    get(b, m) {
                      if ((m === 'run' || m === 'all') && !fired && sql.includes(tag))
                        return async () => {
                          fired = true;
                          await mutate(original);
                          return m === 'run' ? b.run() : b.all();
                        };
                      const v = Reflect.get(b, m, b);
                      return typeof v === 'function' ? v.bind(b) : v;
                    },
                  });
                  if (sql.includes(tag)) tagged.set(proxy, bound);
                  return proxy;
                };
              const v = Reflect.get(statement, member, statement);
              return typeof v === 'function' ? v.bind(statement) : v;
            },
          });
        };
      if (property === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (!fired && statements.some((x) => tagged.has(x))) {
            fired = true;
            await mutate(original);
          }
          return target.batch(statements.map((x) => tagged.get(x) ?? x));
        };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  try {
    return { result: await call(), fired };
  } finally {
    env.DB = original;
  }
}
