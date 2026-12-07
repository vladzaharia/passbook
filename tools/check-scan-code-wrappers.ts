// Wrapper helpers for check-scan-code: an export of a reviewed caller that returns an opened code is itself an opener.
import { stripComments } from './authority-scope-statements.ts';

const EXPORT_FN =
  /\bexport\s+(?:async\s+)?function\s+(\w+)|\bexport\s+const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+?)?=>/g;

/** A wrapper map's export names, flattened. */
export function wrapperNames(wrappers: Readonly<Record<string, readonly string[]>>): string[] {
  return Object.values(wrappers).flat();
}

/** Exported functions of a reviewed caller whose body names an opener and that WRAPPERS does not list. */
export function unlistedWrappers(
  rel: string,
  text: string,
  opener: RegExp,
  listed: Readonly<Record<string, readonly string[]>>,
  isOpenerName: RegExp,
): string[] {
  const code = stripComments(text).text;
  const hits = [...code.matchAll(EXPORT_FN)];
  const out: string[] = [];
  hits.forEach((m) => {
    const name = m[1] ?? m[2] ?? '';
    if (isOpenerName.test(name) || listed[rel]?.includes(name)) return;
    // The export's own text: up to the next top-level declaration.
    const rest = code.slice(m.index + 1);
    const end = rest.search(
      /\n(?=(?:export|async function|function|const|let|class|type|interface|enum)\b)/,
    );
    const body = end < 0 ? rest : rest.slice(0, end);
    if (opener.test(body))
      out.push(
        `${rel}: exports ${name}, which calls an opener; list it in WRAPPERS or REVIEWED_EXPORTS`,
      );
  });
  return out;
}

/** A non-seam file that re-exports an opener, or everything from a seam file. */
export function reExportedOpeners(
  rel: string,
  text: string,
  opener: RegExp,
  seamModules: readonly string[],
): string[] {
  const code = stripComments(text).text;
  for (const m of code.matchAll(
    /\bexport\s*(\*|\{[^}]*\})(?:\s+as\s+\w+)?\s*from\s*['"]([^'"]+)['"]/g,
  )) {
    const spec = m[1] ?? '';
    const from =
      (m[2] ?? '')
        .replace(/\.tsx?$/, '')
        .split('/')
        .pop() ?? '';
    if (spec === '*' ? seamModules.includes(from) : opener.test(spec))
      return [`${rel}: re-exports an opener; import it where it is used`];
  }
  return [];
}
