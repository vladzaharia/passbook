// SELECT-shape helpers for check-scan-code: star selects over `passes`, `scan_code` anywhere in a select list, and the column name held in a constant.
import { stripComments } from './authority-scope-statements.ts';

interface Select {
  /** Top-level select items, split on commas outside parentheses. */
  items: string[];
  /** The FROM clause at the statement's own depth: nested selects are blanked. */
  from: string;
}

const CLAUSE_END = /\b(?:WHERE|GROUP\s+BY|ORDER\s+BY|LIMIT|HAVING|UNION|WINDOW|RETURNING)\b/i;

/** Every `SELECT ... FROM ...` in the text, nested ones included, read with parenthesis depth. */
function selects(code: string): Select[] {
  const out: Select[] = [];
  for (const m of code.matchAll(/\bSELECT\b/gi)) {
    let depth = 0;
    let i = m.index + 6;
    let start = i;
    const items: string[] = [];
    let from = -1;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) break;
        depth--;
      } else if (c === ';' && depth === 0) break;
      else if (depth === 0 && c === ',') {
        items.push(code.slice(start, i));
        start = i + 1;
      } else if (
        depth === 0 &&
        /^FROM\b/i.test(code.slice(i, i + 5)) &&
        /\W/.test(code[i - 1] ?? ' ')
      ) {
        items.push(code.slice(start, i));
        from = i + 4;
        break;
      }
    }
    if (from < 0) continue;
    let clause = '';
    depth = 0;
    for (let j = from; j < code.length; j++) {
      const c = code[j];
      if (c === '(') {
        depth++;
        clause += ' ';
      } else if (c === ')') {
        if (depth === 0) break;
        depth--;
      } else if (c === ';' && depth === 0) break;
      else if (depth === 0) clause += c;
    }
    out.push({ items, from: clause.split(CLAUSE_END)[0] ?? '' });
  }
  return out;
}

/** The names `passes` goes by in a FROM clause. */
function passesNames(from: string): Set<string> {
  const names = new Set<string>();
  for (const m of from.matchAll(/(?<![.\w])passes\b(?!\s*\.)(?:\s+(?:AS\s+)?([a-z_]\w*))?/gi)) {
    names.add('passes');
    const alias = m[1];
    if (alias && !/^(?:JOIN|LEFT|RIGHT|INNER|CROSS|OUTER|ON|USING|NATURAL)$/i.test(alias))
      names.add(alias);
  }
  return names;
}

/** A star select over `passes`, bare or aliased, in a file not on the reviewed list. */
export function unreviewedStarSelect(
  rel: string,
  text: string,
  allowed: ReadonlySet<string>,
): string[] {
  if (allowed.has(rel)) return [];
  for (const s of selects(stripComments(text).text)) {
    const names = passesNames(s.from);
    if (names.size === 0) continue;
    for (const raw of s.items) {
      const item = raw.trim().replace(/^(?:DISTINCT|ALL)\s+/i, '');
      const alias = /^([a-z_]\w*)\.\*$/i.exec(item)?.[1];
      if (item === '*' || (alias && names.has(alias)))
        return [
          `${rel}: selects every passes column, scan_code included; review it and add it to STAR_SELECTS`,
        ];
    }
  }
  return [];
}

/** A select list that names `scan_code` among its top-level items, wherever it sits, in a file not on the reviewed list. */
export function unreviewedScanCodeItem(
  rel: string,
  text: string,
  allowed: ReadonlySet<string>,
): string[] {
  if (allowed.has(rel)) return [];
  for (const s of selects(stripComments(text).text))
    if (s.items.some((item) => /(?<![\w.])(?:\w+\.)?scan_code\b/.test(item)))
      return [`${rel}: selects scan_code, a digest; review it and add it to SCAN_CODE_READERS`];
  return [];
}

/** A string constant equal to the column name, which a query can interpolate unseen. */
export function unreviewedScanCodeName(
  rel: string,
  text: string,
  allowed: ReadonlySet<string>,
): string[] {
  if (allowed.has(rel)) return [];
  return /\b(?:const|let|var)\s+\w+[^=;]*=\s*(['"`])(?:\w+\.)?scan_code\1/.test(
    stripComments(text).text,
  )
    ? [
        `${rel}: holds the scan_code column name in a string; review it and add it to SCAN_CODE_READERS`,
      ]
    : [];
}
