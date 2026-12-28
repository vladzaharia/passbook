import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { readJsonc } from './jsonc.ts';

export interface AuxConfig {
  name?: string;
  main?: string;
  d1_databases?: { binding: string; database_name?: string; database_id?: string }[];
  vars?: Record<string, unknown>;
  secrets?: { required?: string[] };
  account_id?: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  route?: unknown;
  routes?: unknown;
  services?: { binding: string; service: string }[];
  observability?: { traces?: { enabled?: boolean }; logs?: { invocation_logs?: boolean } };
  tail_consumers?: { service: string }[];
  send_email?: { name: string }[];
}

/** The Worker that receives every other Worker's logs and mails the alert codes. */
export const TAIL_WORKER = 'alerts';

/** What the main Worker's wrangler.jsonc fixes for every auxiliary Worker. */
export interface MainFacts {
  accountId?: string;
  /** The Polaris ID origin: the main Worker's OIDC_ISSUER. */
  idpOrigin?: string;
  /** Services the main Worker lists in `tail_consumers`. */
  tailConsumers?: string[];
}

/** Rules for one named Worker, on top of the ones every auxiliary Worker gets. */
const WORKER_RULES: Record<string, (config: AuxConfig, main: MainFacts) => string[]> = {
  // The tail consumer receives every producer's log lines and request URLs: no traces, no invocation logs, no tail of its own.
  alerts: (config) => {
    const out: string[] = [];
    if (config.tail_consumers?.length) out.push('tail_consumers must not be set (no tail loops).');
    if (config.observability?.traces?.enabled !== false)
      out.push('observability.traces.enabled must be false (tail events carry request URLs).');
    if (config.observability?.logs?.invocation_logs !== false)
      out.push('observability.logs.invocation_logs must be false.');
    if (!config.send_email?.some((e) => e.name === 'EMAIL'))
      out.push('the EMAIL send_email binding is missing.');
    return out;
  },
  'record-issuer': (config) => {
    const out: string[] = [];
    if (
      config.observability?.traces?.enabled !== false ||
      config.observability?.logs?.invocation_logs !== false
    )
      out.push('Disable traces and invocation logs for private record requests.');
    if (config.services?.length || config.d1_databases?.length)
      out.push('Keep the record issuer separate from application data.');
    if (config.vars && 'TEST_RECORD_KEYRING' in config.vars)
      out.push('TEST_RECORD_KEYRING must be an issuer-only secret.');
    return out;
  },
  'polaris-binding': (config, main) => {
    const out: string[] = [];
    if (config.observability?.traces?.enabled !== false)
      out.push('observability.traces.enabled must be false (calls carry the API key).');
    if (!main.idpOrigin || config.vars?.POCKET_ID_ORIGIN !== main.idpOrigin)
      out.push(
        `vars.POCKET_ID_ORIGIN must equal the main Worker's OIDC_ISSUER (${main.idpOrigin}).`,
      );
    if (!config.services?.some((s) => s.binding === 'POLARIS'))
      out.push('the POLARIS service binding is missing.');
    return out;
  },
};

export function readMainFacts(root: string): MainFacts {
  const main = readJsonc<{
    account_id?: string;
    vars?: Record<string, unknown>;
    tail_consumers?: { service: string }[];
  }>(resolve(root, 'wrangler.jsonc'));
  const issuer = main.vars?.OIDC_ISSUER;
  return {
    accountId: main.account_id,
    idpOrigin: typeof issuer === 'string' ? issuer : undefined,
    tailConsumers: (main.tail_consumers ?? []).map((t) => t.service),
  };
}

const ZERO_UUID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER = /placeholder|<[^>]+>|changeme/i;

/** Files whose change can alter any auxiliary Worker's deploy, besides its own folder and imports. */
export const COMMON_TRIGGERS = [
  'package.json',
  'tsconfig*.json',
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

/** Folders in deploy order: a Worker another one names in `tail_consumers` or `services` comes first. */
export function deployOrder(
  configs: Record<string, Pick<AuxConfig, 'tail_consumers' | 'services'>>,
): string[] {
  const names = Object.keys(configs).sort();
  const deps = (n: string): string[] =>
    [
      ...(configs[n]?.tail_consumers ?? []).map((t) => t.service),
      ...(configs[n]?.services ?? []).map((s) => s.service),
    ].filter((d) => d !== n && names.includes(d));
  const out: string[] = [];
  const visiting = new Set<string>();
  const visit = (n: string): void => {
    if (out.includes(n) || visiting.has(n)) return;
    visiting.add(n);
    for (const d of deps(n).sort()) visit(d);
    out.push(n);
  };
  for (const n of names) visit(n);
  return out;
}

/** Problems that make deploying this Worker wrong: the main Worker's placeholder guard, for an auxiliary config. */
export function configProblems(folder: string, config: AuxConfig, main: MainFacts): string[] {
  const problems: string[] = [];
  // Reached only through a service binding: nothing may expose it, and it lives in the main Worker's account.
  if (config.workers_dev !== false) problems.push('workers_dev must be false.');
  if (config.preview_urls !== false) problems.push('preview_urls must be false.');
  if (config.route !== undefined || config.routes !== undefined)
    problems.push('route and routes must not be set.');
  if (!main.accountId || config.account_id !== main.accountId)
    problems.push("account_id must equal the main Worker's.");
  problems.push(...(WORKER_RULES[folder]?.(config, main) ?? []));
  if (folder !== TAIL_WORKER && !config.tail_consumers?.some((t) => t.service === TAIL_WORKER))
    problems.push(`tail_consumers must list "${TAIL_WORKER}" so its alerts reach a person.`);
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
          /(?:from|import\(?)\s*['"](\.[^'"]*)['"]/g,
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

/** The version the newest deployment from `wrangler deployments list --json` serves, or null (no deployment, bad output). */
export function currentVersionId(listOutput: string): string | null {
  try {
    const list = (
      JSON.parse(listOutput) as { created_on?: string; versions?: { version_id: string }[] }[]
    )
      .slice()
      .sort((a, b) => String(a.created_on).localeCompare(String(b.created_on)));
    return list.at(-1)?.versions?.[0]?.version_id ?? null;
  } catch {
    return null;
  }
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

/** Problems with the main Worker's own `tail_consumers`: without `alerts` nothing mails the wallet's alert codes. */
export function mainTailProblems(main: MainFacts): string[] {
  return main.tailConsumers?.includes(TAIL_WORKER)
    ? []
    : [`wrangler.jsonc: tail_consumers must list "${TAIL_WORKER}".`];
}

/** Workers whose live script settings lack the `alerts` tail consumer, from the script-settings API result. */
export function missingTail(settings: { tail_consumers?: { service?: string }[] | null }): boolean {
  return !settings.tail_consumers?.some((t) => t.service === TAIL_WORKER);
}
