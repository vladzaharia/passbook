// Fails when docs/api/openapi.v1.json breaks clients of the version on the base ref, or breaks the SDK naming and coverage rules (tools/lib/openapi-ratchet.ts). Run in `npm run check:rules`.
// Base: $OPENAPI_BASE or origin/main. Without that ref locally the check is skipped with a notice; in CI it fails;
// src/worker/platform/openapi-snapshot.test.ts still pins the snapshot to the live document.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { noticeFailures, pendingKey, sessionOnly } from './lib/changelog.ts';
import {
  baseResolves,
  baseVersions,
  diffAgainstBase,
  noticeFiles,
  readVersions,
} from './lib/changelog-files.ts';
import { exampleFailures } from './lib/example-lint.ts';
import { showAt } from './lib/git-show.ts';
import {
  type ApprovedRemoval,
  approvedRemovalFailures,
  backdatedDeprecations,
  type Doc,
} from './lib/openapi-diff.ts';
import { coverage, FLAGS, ratchetFailures, type SdkNames } from './lib/openapi-ratchet.ts';

const SNAPSHOT = 'docs/api/openapi.v1.json';
const NAMES = 'docs/api/sdk-names.json';
const root = resolve(import.meta.dirname, '..');
const base = process.env.OPENAPI_BASE ?? 'origin/main';

const show = (ref: string, file: string): string | null => showAt(root, ref, file);
const read = <T>(file: string): T => JSON.parse(readFileSync(resolve(root, file), 'utf8')) as T;
const parse = <T>(raw: string | null): T | null => (raw === null ? null : (JSON.parse(raw) as T));

baseResolves(root); // throws in CI when the base is missing: the rules below would all skip
const approved = read<ApprovedRemoval[]>('tools/openapi-approved-removals.json');
const prev = parse<Doc>(show(base, SNAPSHOT));
const next = read<Doc>(SNAPSHOT);
const failures = ratchetFailures({
  base: prev,
  next,
  baseNames: parse<SdkNames>(show(base, NAMES)),
  nextNames: read<SdkNames>(NAMES),
  approvedIds: approved.map((a) => a.operationId),
});
const diff = diffAgainstBase(root) ?? [];
const diffClass = new Map(diff.map((c) => [pendingKey(c), c.class]));
if (prev) {
  failures.push(
    ...approvedRemovalFailures(prev, next, approved),
    ...backdatedDeprecations(prev, next),
  );
  // A breaking change ships with a notice (docs/api/changelog): who it reaches, before, after and the steps. An opt-in one
  // needs a PassBook-Version the base lacks; one for everyone needs a reason (tools/lib/changelog-notices.ts).
  failures.push(
    ...noticeFailures({
      // A fragment's `class` is data a person can edit: a change in the diff takes the diff's class.
      files: noticeFiles(root).map((f) => ({
        ...f,
        changes: f.changes.map((c) => ({ ...c, class: diffClass.get(c.key) ?? c.class })),
      })),
      versions: readVersions(root).versions.map((v) => v.date),
      baseVersions: baseVersions(root)?.versions.map((v) => v.date) ?? null,
      diffKeys: new Set(diff.map(pendingKey)),
      // A status that only a browser session ever received, before and after, may change without a client acting.
      sessionOnly: (op) => sessionOnly(prev, op) && sessionOnly(next, op),
    }),
  );
} else
  console.log(
    `check-openapi: no ${SNAPSHOT} on ${base}; breaking-change and coverage checks skipped`,
  );
failures.push(...exampleFailures(next));
const counts = coverage(next);
console.log(
  `check-openapi: key-callable coverage ${FLAGS.map((f) => `${f} ${counts[f][0]}/${counts[f][1]}`).join(', ')}`,
);
if (failures.length) {
  console.error(`check-openapi: ${failures.length} failure(s) against ${base}:`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`check-openapi: ok against ${base}`);
