// One command for the cross-cutting tests: inventories, snapshots, lint-style tests and budgets that every new
// route, table, page, operation or migration must be listed in. A PR is green alone and red in combination when it
// misses one of them; this runs them all on one head in a few minutes instead of across the CI shards.
// `npm run check:combined [-- extra vitest args]`. Add a test here when it enumerates something a feature must join.
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** Each group is a one-line reason and the test files or globs behind it. */
export const GROUPS: { reason: string; paths: string[] }[] = [
  {
    reason:
      'Test sharing and physical issuance keep account, pass, scanner and issuer authority separate',
    paths: [
      'src/worker/modules/people/profile-rollout-journey.test.ts',
      'src/worker/modules/org-lifecycle/physical-purge.test.ts',
      'src/worker/modules/passes/credential-erasure.test.ts',
      'src/worker/modules/scan/party-nfc.test.ts',
      'src/worker/modules/scan/observations.test.ts',
      'src/worker/modules/scan/scanning-session-history-zone.test.ts',
      'src/worker/modules/scan/party-independent-tickets.test.ts',
      'src/worker/modules/scan/guest-allowances-profile.test.ts',
      'src/worker/modules/scan/admission-door-change.test.ts',
      'src/worker/modules/scan/party-final-exit.test.ts',
      'src/worker/modules/scan/admission-unit-counts.test.ts',
      'src/worker/modules/scan/read-corpus.test.ts',
      'src/worker/modules/carriers/blank-stock.test.ts',
      'src/worker/modules/scan/credential-roster.test.ts',
      'src/worker/modules/scan/credential-device.test.ts',
      'src/shared/scan-settings-groups.test.ts',
      'src/web/scan/machine/verdict-lines.test.ts',
      'src/web/scan/offline/credential-outcome.test.ts',
      'src/worker/modules/nfc/record-job-issue.test.ts',
      'src/worker/modules/nfc/record-assignments.test.ts',
      'tools/test-records.test.ts',
      'tools/lib/record-issuer-binding.test.ts',
      'test/record-issuer/issuer.test.ts',
      'test/record-issuer/issuance.test.ts',
    ],
  },
  {
    reason: 'The iOS generated contract-ops list must match the native contracts',
    paths: ['src/shared/contracts/native-contract-ops.test.ts'],
  },
  {
    reason: 'Shipped web code uses no HTML or style sink the production CSP refuses',
    paths: ['tools/check-dom-sinks.test.ts'],
  },
  {
    reason:
      'The screen stage, its rig extension and the screen scenes stay out of every entry and the error pages',
    paths: [
      'src/web/ui/screen-stage/bundle-guard.test.ts',
      'src/web/ui/error-stage/bundle-guard.test.ts',
      'tools/check-bundle-screen-stage.test.ts',
      'tools/check-bundle-error-stage.test.ts',
    ],
  },
  {
    reason: 'Route table, OpenAPI snapshot, operation lists and guard inventories list every route',
    paths: [
      'src/worker/app-routes.test.ts',
      'src/worker/platform/openapi-snapshot.test.ts',
      'src/worker/platform/openapi-secret-keys.test.ts',
      'src/worker/platform/openapi-lists.test.ts',
      'src/worker/platform/openapi-guard-parity.test.ts',
      'src/worker/platform/openapi-feature.test.ts',
      'src/worker/platform/openapi-examples.test.ts',
      'src/worker/platform/step-up.test.ts',
      'src/worker/platform/route-inventory.test.ts',
      'src/worker/platform/app-session-*.test.ts',
      'src/worker/platform/feature-guard.test.ts',
      'src/worker/modules/feature-limits-coverage.test.ts',
      'src/worker/modules/workbench/inventory.test.ts',
      'src/worker/modules/scan/routes-key-parity.test.ts',
      'src/worker/modules/scan/guard-no-desk-actions.test.ts',
      'src/worker/modules/scan/guard-cache-audit.test.ts',
      'src/worker/modules/scan/scanning-session-archive-fence.test.ts',
      'test/polaris-binding/route-table.test.ts',
    ],
  },
  {
    reason: 'Authority, key rewrap and export tables list every table and column',
    paths: [
      'src/worker/platform/authority-tables.test.ts',
      'src/worker/platform/authority-restricted.test.ts',
      'src/worker/platform/authority-restrict.test.ts',
      'src/worker/platform/authority-part-tables.test.ts',
      'src/worker/platform/authority-schema-lists.test.ts',
      'src/worker/platform/authority-columns.test.ts',
      'src/worker/platform/authority-catalog.test.ts',
      'src/worker/modules/keys/rewrap-tables.test.ts',
      'src/worker/modules/org-lifecycle/repo-export.test.ts',
      'src/worker/modules/org-lifecycle/repo-plan.test.ts',
    ],
  },
  {
    reason: 'Migration order, numbering and the cutover run over every migration',
    paths: [
      'test/migrations.test.ts',
      'test/migrations-prefix.test.ts',
      'test/cutover/*.test.ts',
      'tools/lib/migration-numbers.test.ts',
      'tools/lib/migration-order.test.ts',
      'tools/lib/migrations-frozen.test.ts',
    ],
  },
  {
    reason:
      'Every outlet of a pass link, file or wallet save is listed against the linked-badge guard',
    paths: ['src/worker/modules/passes/linked-inventory.test.ts'],
  },
  {
    reason: 'A rolling pass shows its static scan code on no holder route, page, mail or log',
    paths: [
      'src/worker/modules/public/rolling-holder.test.ts',
      'src/worker/modules/bundles/rolling-public.test.ts',
    ],
  },
  {
    reason: 'The Google rotating barcode keeps its field shape and no key reaches a log',
    paths: ['src/worker/modules/wallet-providers/rolling-google-canary.test.ts'],
  },
  {
    reason: 'Developer docs snippets, guides and the reference sandbox cover every operation',
    paths: ['test/developers/*.test.ts', 'tools/gen-reference-examples.test.ts'],
  },
  {
    reason: 'Per-mode and per-scope tables and the Worker config list every limit and key',
    paths: [
      'src/worker/platform/rate-limit-wrangler.test.ts',
      'src/worker/modules/developer/sandbox.test.ts',
      'src/worker/modules/developer/sandbox-operations-pinned.test.ts',
      'tools/wrangler-config.test.ts',
      'tools/sandbox-ceiling.test.ts',
      'tools/sandbox-key-scopes.test.ts',
    ],
  },
  {
    reason: 'SDK generators and the catalog icons list every operation and plan',
    paths: ['tools/gen-sdk-*.test.ts', 'src/shared/catalog/v1.test.ts'],
  },
  {
    reason: 'Web kit lint, retired controls, motion, nav and icon lists cover every page and rule',
    paths: [
      'src/web/ui/kit-lint.test.ts',
      'src/web/ui/kit-retired.test.ts',
      'src/web/styles/reduce-motion.test.ts',
      'src/web/lib/nav.test.ts',
      'src/web/admin/status/icons.test.ts',
      'src/web/billing/inclusions/row-icons.test.ts',
      'src/web/workbench/poll-budget.test.ts',
      'tools/dev/lib/coverage.test.ts',
    ],
  },
  {
    reason: 'Round-trip and output budgets fail when a path adds a D1 trip',
    paths: [
      'src/worker/modules/scan/*-trips.test.ts',
      'src/worker/modules/scan/*-round-trips.test.ts',
      'src/worker/modules/scan/*-budget.test.ts',
      'src/worker/modules/scan/display-history-budgets.test.ts',
      'src/worker/modules/connections/sync-trips.test.ts',
      'src/worker/modules/passes/*-trips.test.ts',
    ],
  },
  {
    reason:
      'A pass code sits in no table, every emitter shows it, and the conversion moves a legacy row',
    paths: [
      'src/worker/modules/passes/scan-code-all-tables.test.ts',
      'src/worker/modules/passes/scan-code-emitters.test.ts',
      'src/worker/modules/passes/scan-code-at-rest-job.test.ts',
    ],
  },
];

/** The files each entry names, relative to the repo root; an entry that names none is returned in `missing`. */
export function expand(groups = GROUPS, cwd = root): { files: string[]; missing: string[] } {
  const files = new Set<string>();
  const missing: string[] = [];
  for (const path of groups.flatMap((g) => g.paths)) {
    const found = globSync(path, { cwd });
    if (!found.length) missing.push(path);
    for (const f of found) files.add(f);
  }
  return { files: [...files].sort(), missing };
}

if (import.meta.main) {
  const { files, missing } = expand();
  if (missing.length) {
    console.error(`check:combined lists files that do not exist:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`check:combined: ${files.length} test files`);
  const run = spawnSync(
    'npx',
    // Long timeouts: on a loaded machine the worker tests pass slowly, and a 30 s default reads as a failure.
    [
      'vitest',
      'run',
      ...files,
      '--maxWorkers=4',
      '--testTimeout=120000',
      '--hookTimeout=120000',
      ...process.argv.slice(2),
    ],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: '--no-experimental-webstorage' },
    },
  );
  process.exit(run.status ?? 1);
}
