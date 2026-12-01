// Writes this branch's changelog fragment, docs/api/changelog/<date>-<branch>.json: the diff of the
// OpenAPI snapshot against the base ref (OPENAPI_BASE or origin/main), keeping every note already
// written. A leftover unreleased.json is folded in and deleted. Run via `npm run gen`;
// check-developers fails while an entry has no note.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { laDate, ownFragmentFile, planFragment } from './lib/changelog.ts';
import {
  BASE,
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
if (changed === null) console.log(`gen-changelog: no snapshot on ${BASE}; fragments kept`);
else {
  const slug = currentSlug(root);
  const today = laDate(new Date());
  const fragments = readFragments(root);
  const file = ownFragmentFile(fragmentsNotAtBase(root), slug) ?? `${today}-${slug}.json`;
  const legacy = readLegacyPending(root);
  const plan = planFragment({
    existing: fragments.get(file) ?? null,
    changed,
    legacy: legacy ?? [],
    today,
  });
  const path = resolve(root, CHANGELOG_DIR, file);
  if (plan) writeFileSync(path, json(plan));
  else if (existsSync(path)) rmSync(path);
  if (legacy) rmSync(resolve(root, UNRELEASED));
  const bare = plan?.changes.filter((p) => !p.note.trim()).length ?? 0;
  console.log(
    `gen-changelog: ${plan ? `${plan.changes.length} in ${file}` : 'no changes'}, ${bare} without a note`,
  );
}
