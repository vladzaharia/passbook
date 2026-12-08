// The SQL backstop of the sign-in rule (`repo-session-strength-sql.ts`) is imported only by the sites below.
// Each site decides which org its session proves (`strongForOrgSql`, `consoleSessionSql`) or states why it
// proves none (`STRONG_AMR_SQL`: an org sign-on session never passes it). A new site is added here with a
// reason, in review. Run in `npm run check:rules`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './authority-scope-statements.ts';

const root = resolve(import.meta.dirname, '..');
const HELPERS = ['STRONG_AMR_SQL', 'strongForOrgSql', 'consoleSessionSql'] as const;
const OWNER = 'src/worker/platform/repo-session-strength-sql.ts';
const TEST_FILE =
  /\.test\.tsx?$|(^|\/)[a-z0-9-]*(?:test-support|fixtures?)\.tsx?$|-test-fixtures\.tsx?$/;

/** Frozen site list: file, the helpers it may import, and why. */
export const SESSION_SQL_SITES: Record<string, { helpers: readonly string[]; reason: string }> = {
  'src/worker/platform/authority-principal.ts': {
    helpers: ['STRONG_AMR_SQL', 'consoleSessionSql'],
    reason:
      'membership liveness proves the membership org; platform and personal-org sessions need an admin role',
  },
  'src/worker/modules/passes/repo-authority.ts': {
    helpers: ['STRONG_AMR_SQL', 'consoleSessionSql'],
    reason:
      'the tenant write proves the membership org; the platform admin session needs an admin role',
  },
  'src/worker/modules/templates/repo-authority.ts': {
    helpers: ['strongForOrgSql'],
    reason: 'the platform arm of a template write proves the template org (none: it fails closed)',
  },
  'src/worker/modules/workbench/repo.ts': {
    helpers: ['strongForOrgSql'],
    reason: 'a member token proves the membership org it was minted for',
  },
  'src/worker/modules/developer/repo-try.ts': {
    helpers: ['consoleSessionSql'],
    reason: 'a try key proves the org of the key',
  },
  'src/worker/modules/operations/repo-fence.ts': {
    helpers: ['strongForOrgSql'],
    reason: 'an operation write proves the operation org',
  },
  'src/worker/modules/developer/repo-grants.ts': {
    helpers: ['STRONG_AMR_SQL'],
    reason: 'sandbox grants: an org sign-on session never holds a sandbox',
  },
  'src/worker/modules/developer/repo-grants-reset.ts': {
    helpers: ['STRONG_AMR_SQL'],
    reason: 'sandbox grants: an org sign-on session never holds a sandbox',
  },
  'src/worker/modules/org-lifecycle/repo.ts': {
    helpers: ['STRONG_AMR_SQL'],
    reason: 'org deletion and transfer need Polaris ID, never an org sign-on',
  },
};

/** One line per import of a helper, or of the module, by a file that is not on the list for it. */
export function sessionSqlImports(rel: string, text: string): string[] {
  if (rel === OWNER || TEST_FILE.test(rel) || !/^src\//.test(rel)) return [];
  const { text: code } = stripComments(text);
  const imports = [
    ...code.matchAll(
      /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"][^'"]*repo-session-strength-sql(?:\.ts)?['"]/g,
    ),
  ];
  const site = SESSION_SQL_SITES[rel];
  const problems: string[] = [];
  for (const m of imports) {
    const names = (m[1] ?? '').split(',').map(
      (n) =>
        n
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0] ?? '',
    );
    for (const name of names.filter((n) => (HELPERS as readonly string[]).includes(n)))
      if (!site?.helpers.includes(name))
        problems.push(
          `${rel} imports ${name} from repo-session-strength-sql.ts but is not on SESSION_SQL_SITES (tools/check-session-sql.ts): name the org the session proves, or why none, and add it with a reason`,
        );
  }
  return problems;
}

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}

if (import.meta.main) {
  const problems: string[] = [];
  for (const file of sources(join(root, 'src'))) {
    const rel = relative(root, file);
    problems.push(...sessionSqlImports(rel, readFileSync(file, 'utf8')));
  }
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n`);
    process.exit(1);
  }
}
