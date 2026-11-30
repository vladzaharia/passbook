// A device role is tested through the predicates in `src/shared/scan-roles.ts`, never compared to a literal:
// `!== 'scan'` once meant "screen" and a kiosk is neither. Run in `npm run check:rules`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './authority-scope-statements.ts';

const root = resolve(import.meta.dirname, '..');
const DIRS = ['src/worker/modules/scan', 'src/web/scan', 'src/shared'];
const OWNER = 'src/shared/scan-roles.ts';
const TEST_FILE =
  /\.test\.tsx?$|(^|\/)[a-z0-9-]*(?:test-support|fixtures?)\.tsx?$|-test-fixtures\.tsx?$/;
const ROLES = 'scan|customer|monitor|kiosk';
// A device role: `x.deviceRole`, a bare `role`, `d.role` (a door's device), `args.role` or a call like `roleOf(x)`.
// (`attachment.role` and `authority.roles` are other things.)
const DEVICE_ROLE = String.raw`(?:[\w$]+\??\.)*deviceRole`;
const SUBJECT = String.raw`${DEVICE_ROLE}|(?<![.\w$])role|\b(?:d|dev|device|scanner|args)\.role|[\w$.]*[rR]ole\w*\([^()]*\)`;
// Compared to a role literal, either side, `===` or `!==`; `.includes(x.deviceRole)`; `switch (role)`.
const COMPARE = new RegExp(
  String.raw`(?:${SUBJECT})\s*[!=]==\s*'(?:${ROLES})'|'(?:${ROLES})'\s*[!=]==\s*(?:${SUBJECT})(?![\w$])|\.includes\(\s*${DEVICE_ROLE}\s*\)|\bswitch\s*\(\s*(?:${SUBJECT})\s*\)`,
  'g',
);

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}

/** `file:line` of each raw device role comparison; comments, tests and fixtures are not checked. */
export function rawRoleComparisons(rel: string, text: string): string[] {
  if (rel === OWNER || TEST_FILE.test(rel) || !DIRS.some((d) => rel.startsWith(`${d}/`))) return [];
  const { text: code } = stripComments(text);
  return [...code.matchAll(COMPARE)].map(
    (m) =>
      `${rel}:${code.slice(0, m.index ?? 0).split('\n').length} compares a device role to a literal, or tests it with includes or switch; use isStaffDeviceRole, isScreenRole, isKioskRole, isCustomerRole or isMonitorRole`,
  );
}

if (import.meta.main) {
  const problems: string[] = [];
  for (const dir of DIRS)
    for (const file of sources(join(root, dir))) {
      const rel = relative(root, file);
      problems.push(...rawRoleComparisons(rel, readFileSync(file, 'utf8')));
    }
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n`);
    process.exit(1);
  }
}
