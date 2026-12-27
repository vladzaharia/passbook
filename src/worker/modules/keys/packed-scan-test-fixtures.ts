import { all } from '../../platform/db.ts';

/** Columns that hold a packed envelope on purpose (sandbox/captured-body.ts). */
const REGISTERED = new Set(['captured_emails.html', 'captured_emails.text']);

/**
 * Every TEXT or BLOB column, outside the registry, that holds a value shaped like a packed envelope
 * (`enc1:` as captured emails keep it, `sc1.` as scan cursors do). An envelope kept somewhere the rewrap
 * does not look would stop opening the day its KEK is deleted.
 */
export async function packedEnvelopeColumns(db: D1Database): Promise<string[]> {
  const tables = await all<{ name: string }>(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'",
  );
  const found: string[] = [];
  // Most tables in this fixture are empty. Ask SQLite about 40 tables per trip
  // before walking the columns: the prior loop crossed D1 once per column.
  const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
  for (let offset = 0; offset < tables.length; offset += 40) {
    const part = tables.slice(offset, offset + 40);
    const probes = part.map(({ name }, i) => `EXISTS(SELECT 1 FROM ${quoted(name)}) AS t${i}`);
    const [populated] = await all<Record<string, number>>(db, `SELECT ${probes.join(',')}`);
    for (const [n, { name }] of part.entries()) {
      if (!populated?.[`t${n}`]) continue;
      const table = quoted(name);
      const columns = await all<{ name: string }>(db, `PRAGMA table_info(${table})`);
      const scanned = columns.filter((c) => !REGISTERED.has(`${name}.${c.name}`));
      if (scanned.length === 0) continue;
      const expr = scanned.map((column, i) => {
        const value = `CAST(${quoted(column.name)} AS TEXT)`;
        return `MAX(${value} GLOB 'enc1:*' OR ${value} GLOB 'sc1.*') AS c${i}`;
      });
      const [hits] = await all<Record<string, number>>(
        db,
        `SELECT ${expr.join(',')} FROM ${table}`,
      );
      for (const [i, column] of scanned.entries()) {
        if (hits?.[`c${i}`]) found.push(`${name}.${column.name}`);
      }
    }
  }
  return found;
}
