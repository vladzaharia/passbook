// Writes this branch's changelog fragment, docs/api/changelog/<date>-<branch>.json: the diff of the
// OpenAPI snapshot against the base ref (OPENAPI_BASE or origin/main), keeping every note already
// written, dated today. A leftover unreleased.json is folded in and deleted. Run via `npm run gen`;
// check-developers fails while an entry has no note.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  fragmentName,
  laDate,
  ownFragmentFile,
  pendingKey,
  planFragment,
} from './lib/changelog.ts';
import {
  baseRef,
  CHANGELOG_DIR,
  currentSlug,
  diffAgainstBase,
  fragmentsNotAtBase,
  json,
  readFragments,
  readLegacyPending,
  UNRELEASED,
} from './lib/changelog-files.ts';

const root = resolve(import.meta.dirname, '..');

const changed = diffAgainstBase(root);
if (changed === null) console.log(`gen-changelog: no snapshot on ${baseRef()}; fragments kept`);
else if (process.env.CI)
  // CI checks the committed fragment; writing here would hide a stale one from check-developers.
  console.log('gen-changelog: CI checks fragments and does not write them');
else {
  const slug = currentSlug(root);
  const today = laDate(new Date());
  const fragments = readFragments(root);
  const added = fragmentsNotAtBase(root);
  const own = ownFragmentFile(added, slug);
  // Another added fragment (a backfill, a merged sibling) already holds its keys: never twice.
  const held = new Set(
    added
      .filter((f) => f !== own)
      .flatMap((f) => (fragments.get(f)?.changes ?? []).map((p) => p.key)),
  );
  const legacy = readLegacyPending(root);
  const plan = planFragment({
    existing: own ? (fragments.get(own) ?? null) : null,
    changed: changed.filter((c) => !held.has(pendingKey(c))),
    legacy: legacy ?? [],
    today,
  });
  // Dated the day it lands, so the file is renamed whenever gen runs on a later day.
  const file = fragmentName(today, slug);
  if (own && own !== file) rmSync(resolve(root, CHANGELOG_DIR, own), { force: true });
  const path = resolve(root, CHANGELOG_DIR, file);
  if (plan) writeFileSync(path, json(plan));
  else if (existsSync(path)) rmSync(path);
  if (legacy) rmSync(resolve(root, UNRELEASED));
  const bare = plan?.changes.filter((p) => !p.note.trim()).length ?? 0;
  console.log(
    `gen-changelog: ${plan ? `${plan.changes.length} in ${file}` : 'no changes'}, ${bare} without a note`,
  );
}
