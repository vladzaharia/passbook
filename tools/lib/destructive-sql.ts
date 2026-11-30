/** Finds data-destroying statements in a migration. Comments and string literals are ignored; a trigger body is one definition. */
export type DestructiveKind =
  | 'drop-table'
  | 'drop-column'
  | 'rename-table'
  | 'rename-column'
  | 'delete-no-where'
  | 'update-no-where'
  | 'table-rebuild';

export interface Destructive {
  kind: DestructiveKind;
  statement: string;
}

/** Comments become a space, string literals become '', so keywords inside them never match. */
function blank(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] as string;
    const two = sql.slice(i, i + 2);
    if (two === '--') {
      while (i < sql.length && sql[i] !== '\n') i++;
      out += ' ';
    } else if (two === '/*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
      out += ' ';
    } else if (c === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      i++;
      out += "''";
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const WORD = /[A-Za-z_][A-Za-z0-9_]*|[();]|[^\sA-Za-z0-9_();]+/g;

/** Splits on `;`, except inside a CREATE TRIGGER body, which ends at its own END. */
function split(sql: string): string[] {
  const statements: string[] = [];
  let tokens: string[] = [];
  let trigger = false;
  let caseDepth = 0;
  let prev = '';
  for (const token of blank(sql).match(WORD) ?? []) {
    const up = token.toUpperCase();
    if (up === ';') {
      if (!trigger || prev === 'END') {
        if (tokens.length > 0) statements.push(tokens.join(' '));
        tokens = [];
        trigger = false;
        caseDepth = 0;
        prev = '';
        continue;
      }
    } else if (trigger) {
      if (up === 'CASE') caseDepth++;
      else if (up === 'END' && caseDepth > 0) {
        caseDepth--;
        prev = 'CASEEND';
        tokens.push(token);
        continue;
      }
    }
    tokens.push(token);
    prev = up;
    if (
      !trigger &&
      up === 'TRIGGER' &&
      /^CREATE (TEMP |TEMPORARY )?TRIGGER$/i.test(tokens.join(' '))
    )
      trigger = true;
  }
  if (tokens.length > 0) statements.push(tokens.join(' '));
  return statements;
}

const unquote = (s: string) => s.replace(/["`[\]]/g, '').toLowerCase();

/** True when `WHERE` appears outside parentheses (a subquery's WHERE does not filter the outer statement). */
function hasTopLevelWhere(statement: string): boolean {
  let depth = 0;
  for (const token of statement.match(WORD) ?? []) {
    if (token === '(') depth++;
    else if (token === ')') depth--;
    else if (depth === 0 && token.toUpperCase() === 'WHERE') return true;
  }
  return false;
}

export function findDestructive(sql: string): Destructive[] {
  const found: Destructive[] = [];
  const statements = split(sql);
  const renamedTo = new Set<string>();
  for (const s of statements) {
    const m = /^ALTER TABLE \S+ RENAME TO (\S+)$/i.exec(s);
    if (m) renamedTo.add(unquote(m[1] as string));
  }
  const rebuilt = new Set<string>();
  for (const statement of statements) {
    const up = statement.toUpperCase();
    const drop = /^DROP TABLE (?:IF EXISTS )?(\S+)/.exec(up);
    if (drop) {
      const name = unquote(drop[1] as string);
      const rebuild = renamedTo.has(name);
      if (rebuild) rebuilt.add(name);
      found.push({ kind: rebuild ? 'table-rebuild' : 'drop-table', statement });
      continue;
    }
    if (up.startsWith('ALTER TABLE ')) {
      if (/ DROP COLUMN /.test(up)) found.push({ kind: 'drop-column', statement });
      else if (/ RENAME COLUMN /.test(up)) found.push({ kind: 'rename-column', statement });
      else if (/ RENAME (?:TO) /.test(up)) {
        const target = unquote(/ RENAME TO (\S+)/.exec(up)?.[1] ?? '');
        // The rename half of a table rebuild is reported once, on the DROP TABLE.
        if (
          !statements.some((s) =>
            new RegExp(`^DROP TABLE (?:IF EXISTS )?\\S*${target}$`, 'i').test(
              s.replace(/["`[\]]/g, ''),
            ),
          )
        )
          found.push({ kind: 'rename-table', statement });
      }
      continue;
    }
    const first = /^(WITH\b.*?\)\s*)?(DELETE|UPDATE)\b/is.exec(statement);
    const verb = first ? (first[2] as string).toUpperCase() : up.split(' ')[0];
    if ((verb === 'DELETE' || verb === 'UPDATE') && !/^(CREATE|INSERT)\b/.test(up)) {
      if (!hasTopLevelWhere(statement))
        found.push({ kind: verb === 'DELETE' ? 'delete-no-where' : 'update-no-where', statement });
    }
  }
  return found;
}
