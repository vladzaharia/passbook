import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { readJsonc } from './jsonc.ts';

export interface AuxConfig {
  name?: string;
  main?: string;
  d1_databases?: { binding: string; database_name?: string; database_id?: string }[];
  vars?: Record<string, unknown>;
  secrets?: { required?: string[] };
}

const ZERO_UUID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER = /placeholder|<[^>]+>|changeme/i;

/** Files whose change can alter any auxiliary Worker's deploy, besides its own folder and imports. */
export const COMMON_TRIGGERS = [
  'package.json',
  'package-lock.json',
  '.node-version',
  '.github/workflows/deploy.yml',
  'tools/deploy-workers.ts',
  'tools/lib/aux-workers.ts',
];

/** Every folder under workers/, so a new one is deployed or fails a check, never skipped. */
export function workerFolders(root: string): string[] {
  const dir = join(root, 'workers');
  return readdirSync(dir)
    .filter((n) => statSync(join(dir, n)).isDirectory())
    .sort();
}

/** Problems that make deploying this Worker wrong: the main Worker's placeholder guard, for an auxiliary config. */
export function configProblems(folder: string, config: AuxConfig): string[] {
  const problems: string[] = [];
  if (config.name !== folder) problems.push(`name must be "${folder}" (the folder name).`);
  if (!config.main) problems.push('main is missing.');
  for (const db of config.d1_databases ?? []) {
    if (!db.database_id || ZERO_UUID.test(db.database_id) || !UUID.test(db.database_id))
      problems.push(
        `d1_databases ${db.binding}: database_id is a placeholder. Run wrangler d1 create.`,
      );
    if (!db.database_name) problems.push(`d1_databases ${db.binding}: database_name is missing.`);
  }
  for (const [key, value] of Object.entries(config.vars ?? {})) {
    if (typeof value === 'string' && PLACEHOLDER.test(value))
      problems.push(`vars.${key} is a placeholder (${value}).`);
  }
  return problems;
}

/** Repo paths outside the folder that its sources import (first two segments), so a shared change redeploys it. */
export function sharedImports(root: string, folder: string): string[] {
  const base = join(root, 'workers', folder);
  const found = new Set<string>();
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) {
        if (n !== 'node_modules') walk(p);
      } else if (/\.[cm]?[jt]sx?$/.test(n)) {
        for (const m of readFileSync(p, 'utf8').matchAll(
          /(?:from|import\()\s*['"](\.[^'"]*)['"]/g,
        )) {
          const rel = relative(root, resolve(dirname(p), m[1] as string));
          if (!rel.startsWith(`workers/${folder}/`) && !rel.startsWith('..'))
            found.add(rel.split('/').slice(0, 2).join('/'));
        }
      }
    }
  };
  if (existsSync(base)) walk(base);
  return [...found].sort();
}

/** Pathspecs whose change since the last deploy means this Worker must deploy. */
export function triggerPaths(root: string, folder: string): string[] {
  return [`workers/${folder}`, ...sharedImports(root, folder), ...COMMON_TRIGGERS];
}

/** The version a `wrangler deploy` uploaded, from its WRANGLER_OUTPUT_FILE_PATH (one JSON object per line). */
export function deployedVersionId(outputFile: string): string | null {
  for (const line of outputFile.split('\n').reverse()) {
    try {
      const e: unknown = JSON.parse(line);
      if (e && typeof e === 'object' && 'type' in e && e.type === 'deploy' && 'version_id' in e)
        return typeof e.version_id === 'string' ? e.version_id : null;
    } catch {
      // Not a JSON line.
    }
  }
  return null;
}

/** True when the newest deployment from `wrangler deployments list --json` serves `versionId` at 100%. */
export function servesAtFull(listOutput: string, versionId: string): boolean {
  try {
    const list = (
      JSON.parse(listOutput) as {
        created_on?: string;
        versions?: { version_id: string; percentage: number }[];
      }[]
    )
      .slice()
      .sort((a, b) => String(a.created_on).localeCompare(String(b.created_on)));
    const latest = list.at(-1)?.versions ?? [];
    return latest.some((v) => v.version_id === versionId && v.percentage === 100);
  } catch {
    return false;
  }
}

export function readAuxConfig(root: string, folder: string): AuxConfig {
  return readJsonc<AuxConfig>(resolve(root, 'workers', folder, 'wrangler.jsonc'));
}
