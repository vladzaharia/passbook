// Runs after `vite build`: the initial load (entry plus modulepreloads) stays under budget and
// carries no admin-only library, and the Worker carries no e2e provider release.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { brandMotionAssets, brandMotionPlacements } from './lib/brand-motion-assets.ts';
import { e2eReleaseProblems } from './lib/e2e-release.ts';
import { markedAssets, namedAssets } from './lib/marked-assets.ts';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist/client');

// Headroom (owner, 2026-12-04): a budget sits about 10 % above the measured size, rounded up. It is
// there to catch a library or a contract pulled into a first load, not a sweep's few hundred bytes.
// When one trips on ordinary growth, measure and reset it with the same headroom.

/** Console entry, gzip: 230,260 B measured (229,555 B before the offline and stale-app wiring: +0.7 kB for
 * the entry still and the reload marker; the idle prefetch is a lazy chunk). The tooltip, the account menu
 * and its Radix chunks load after first paint. Scanning pages, pass inspection, tables and search controls
 * remain lazy. Route search schemas import only light contract files (pass-list-status.ts), never the
 * pass, scan or template contracts. Budget about 10 % over. */
export const BUDGET_BYTES = 254_000;
/** The scanner's initial load (scan.html), in gzip bytes: 134.1 kB measured (the scan copy tables load with the screens, not with the first paint). The session and native-capability
 * schemas load on demand (they pull most of the contracts): keep new static imports of contracts out of /scan.
 * 135_000 since 2026-12-03: 134,685 B measured in sweep 24 (NX7a's fold and surface rules at 134,372, then the override and guest-code copy).
 * 150_000 since 2026-12-04 (the scanner architecture's own figure): 135,628 B measured in sweep 29 (the device type switch and the kiosk walk-in boot).
 * 163_000 since 2026-12-08: headroom per the owner's rule (about 10% over measured); 148,212 B measured in sweep 119 (page bridge after first paint, Marquee brightness states). */
export const SCAN_BUDGET_BYTES = 163_000;
/**
 * The developer portal's initial load (developers.html), scripts and stylesheets, in gzip bytes.
 * The pages are prerendered, so this is only the enhancement script and the page CSS; the console,
 * playground and tester are lazy chunks.
 */
export const DEV_BUDGET_BYTES = 60_000;
/**
 * The ⌘K search island (palette, kit dialog, cmdk, React): loads on the first ⌘K or click of the
 * search button, so it sits outside the 60 kB: 130 kB measured, of which React and Radix are 90 kB
 * (shared with every other island). The index it fetches has its own 150 kB budget
 * (src/web/developers/search/build.ts). 134,283 B measured in sweep 29.
 */
export const DEV_SEARCH_BUDGET_BYTES = 150_000;
/**
 * The Workbench's shell (workbench/shell/**: its chrome, nav, switcher, palette sources and keys),
 * on top of the SPA entry, in gzip bytes: the lazy chunk carrying its `wb-shell` class, the chunks
 * it imports that the entry does not, and its stylesheet. Workbench v2 §4.6. 43,251 B measured in sweep 29.
 */
export const WB_SHELL_BUDGET_BYTES = 50_000;
/**
 * The bench primitives (workbench/bench/**: list, inspector, split, toolbar, id chip, trace), counted
 * once on top of the entry and the shell, in gzip bytes: the chunk the build names `wb-bench`
 * (vite.config.ts), the chunks it imports and its stylesheet. 24.9 kB measured; Workbench v2 §4.6
 * sets 35 kB.
 */
export const WB_BENCH_BUDGET_BYTES = 35_000;
/** The build names the bench's chunk after this (the `codeSplitting` group in vite.config.ts). */
export const WB_BENCH_CHUNK = 'wb-bench';
/**
 * The host and tool-api (workbench/host/**, lib/tool-api): the chunk the build names `wb-host`, the
 * chunks it imports past the entry. The shell imports it, so the shell's 45 kB already holds it:
 * this line keeps it from growing unseen. 10.8 kB measured with the inbox and events tools merged.
 */
export const WB_HOST_BUDGET_BYTES = 15_000;
/** The build names the host's chunk after this. */
export const WB_HOST_CHUNK = 'wb-host';
/**
 * What every tool route shares (workbench/shell/tool-page, states, the legacy stylesheets, the tool
 * placeholder), counted once on top of the entry, the shell and the bench: the chunk the build names
 * `wb-kit`, the kit controls it imports and its stylesheet. The shared failure classifier
 * (ui/query-failed) is in it; its plan view loads lazily. 24,962 B measured in sweep 29.
 * 30_000 since 2026-12-04: 27,245 B measured in sweep 33, with about 10% headroom.
 */
export const WB_KIT_BUDGET_BYTES = 30_000;
/** The build names the kit's chunk after this. */
export const WB_KIT_CHUNK = 'wb-kit';
/**
 * The console tour engine (ui/tour/engine/**: spotlight, coach card, welcome, Tours menu), loaded on
 * first use, on top of the console entry, in gzip bytes: its lazy `engine` chunk and what it imports
 * (the Radix dialog the entry does not load; the popover is in the entry already). 53.0 kB measured.
 */
export const TOUR_BUDGET_BYTES = 58_000;
export const TOUR_CHUNK = 'engine';
/**
 * The brand motion engine (web/lib/brand-motion/**: feature-mark in, out and signatures), loaded by
 * a MotionBrandMark (or lockup, pill, logo, Buddy) and never under reduced motion, in gzip bytes.
 * 8,416 B measured (2 files); Snap's dust chunk (1.2 kB, first Snap only) is its own file and not
 * counted (esbuild, minified). Found by file name; absent until a placement sets `motion`.
 */
export const BRAND_MOTION_BUDGET_BYTES = 9_700;
/** Carried only by the brand motion chunk (BRAND_MOTION_MARKER in brand-motion.ts); no initial load may contain it. */
export const BRAND_MOTION_MARKER = 'pb-brand-motion:engine';
/** The shared Workbench chunks: no entry (SPA, scanner, docs, site) loads one. */
const WB_CHUNK = new RegExp(`/(${[WB_BENCH_CHUNK, WB_HOST_CHUNK, WB_KIT_CHUNK].join('|')})-`);
/**
 * One tool route (workbench/tools/tool-<name>.tsx), on top of the entry, the shell, the bench and the
 * kit, in gzip bytes: its chunk, the chunks and stylesheets its loader lists. Dynamic imports (the wallet
 * compilers, the barcode encoder) stay out. Workbench v2 §4.6.
 */
export const WB_TOOL_BUDGET_BYTES = 75_000;
/**
 * The Design route (workbench/design on the designer core), on top of the entry, the shell, the bench
 * and the kit, in gzip bytes. The core loads Scan, Wallets, Paper, the stamps compositor, the Code
 * tab, the JSON editor, the local validators and every section but Template and Style on demand
 * (the note atop admin/templates/designer/designer-body.tsx names what stays eager). 223 kB measured in sweep 29.
 */
export const WB_DESIGN_BUDGET_BYTES = 250_000;
/**
 * The tool routes that hold moved code, with their own line where the route is over 75 kB: the
 * anonymous Design route (the blueprints in the designer core, `wb-tool-playground`), which shares the
 * design budget. The quickstart is under 75 kB (60.5 kB measured) since its stage and finished page load lazily.
 */
export const WB_TOOLS_MEASURED: Readonly<Record<string, number>> = {
  logs: WB_TOOL_BUDGET_BYTES,
  console: WB_TOOL_BUDGET_BYTES,
  events: WB_TOOL_BUDGET_BYTES,
  // 81_000 since 2026-12-03: shared chunks the route loads grew from 80,447 to 80,530 B across sweeps 18 to 22
  // (sign-in, connectors, print), with no change in the tool itself; the portal approvals route (BL6) adds its
  // registration to the entry every tool route loads (+265 B).
  // 90_000 since 2026-12-04: 80,327 B measured in sweep 29, with headroom.
  home: 90_000,
  keys: WB_TOOL_BUDGET_BYTES,
  passes: WB_TOOL_BUDGET_BYTES,
  sandbox: WB_TOOL_BUDGET_BYTES,
  quickstart: WB_TOOL_BUDGET_BYTES,
  design: WB_DESIGN_BUDGET_BYTES,
  playground: WB_DESIGN_BUDGET_BYTES,
};
/** The class every tool route's body carries (`wb-tool-logs`): it marks the route's chunk. */
export const WB_TOOL_MARKER = 'wb-tool-';
/** The class only the Workbench shell renders: it marks the shell's chunk and keeps it out of entries. */
export const WB_SHELL_MARKER = 'wb-shell';
/** The print engine's index (src/generated/print-designs.ts) carries this: no entry may load it. */
export const PRINT_DESIGNS_MARKER = 'print-designs:registry';
/** One design's module (src/generated/print-designs/<id>.ts) carries `print-design-module:<id>`: no entry or engine chunk may. */
export const PRINT_DESIGN_MARKER = 'print-design-module:';
/** The chunks that carry the print engine and its index, together, in gzip bytes: what print mode loads before any design. */
export const PRINT_ENGINE_BUDGET_BYTES = 70_000; // 62,335 B measured in sweep 29
/** Each design's chunk, in gzip bytes. */
export const PRINT_DESIGN_BUDGET_BYTES = 5_600; // 5,014 B measured for the poster design in sweep 34
/** The Buddy rig reads its DOM writer from `ErrorStageHost`; every scene registers itself with `.scene("<slug>",`. */
export const ERROR_RIG_MARKER = 'ErrorStageHost';
/** The install: the chunk must write the host, or the rig finds it missing. Dropped when the module is treated as side-effect free. */
export const ERROR_RIG_INSTALL = /\.ErrorStageHost\s*=[^=]/;
/** Error scenes only: `screen-` slugs are the screen stage's (SCREEN_SCENE_PATTERN). */
export const ERROR_SCENE_PATTERN = /\.scene\(["'`]((?!screen-)[a-z0-9-]+)["'`]/g;
/** A screen scene (assets/screen-scenes/<slug>.js) registers through the same call, with a `screen-` slug. */
export const SCREEN_SCENE_PATTERN = /\.scene\(["'`](screen-[a-z0-9-]+)["'`]/g;
/** The frame guard's log code: only the lazy screen stage (mount-screen.ts) carries it; the slot in the page chunk does not. */
export const SCREEN_STAGE_MARKER = 'screen_stage.downgraded';
/** `screenLayout` is set by props-screen.js, which only the screen rig chunk (scene-rig/screen-rig.ts) loads. */
export const SCREEN_RIG_MARKER = 'screenLayout';
/** The shared rig chunk (rig, props, base styles), in gzip bytes. Measured 18,283 B; budget about 10 % over. */
export const ERROR_RIG_BUDGET_BYTES = 20_100;
/** Each scene's own chunk, in gzip bytes. Measured 7,481 B for the largest (bad-gateway); budget about 10 % over. */
export const ERROR_SCENE_BUDGET_BYTES = 8_200;

/** The rig and each error scene are lazy chunks: none may be in the entry, and each stays under its budget. */
export function errorStageAssets(
  read: (url: string) => string,
  files: readonly string[],
  entry: readonly string[],
): { rig: number; scenes: Record<string, number>; errors: string[] } {
  const js = files.filter((f) => f.endsWith('.js'));
  const errors: string[] = [];
  const rigFiles = js.filter((f) => read(f).includes(ERROR_RIG_MARKER));
  const rig = rigFiles.reduce((sum, url) => sum + gzipSync(read(url)).length, 0);
  if (rigFiles.length === 0) errors.push('error stage: no chunk carries the Buddy rig');
  else if (!rigFiles.some((f) => ERROR_RIG_INSTALL.test(read(f))))
    errors.push('error stage: no chunk installs ErrorStageHost (installHost was dropped)');
  if (rig > ERROR_RIG_BUDGET_BYTES)
    errors.push(`error stage rig gzip ${rig} B exceeds budget ${ERROR_RIG_BUDGET_BYTES} B`);
  const scenes: Record<string, number> = {};
  for (const url of js) {
    const slugs = [
      ...new Set([...read(url).matchAll(ERROR_SCENE_PATTERN)].map((m) => m[1] as string)),
    ];
    if (slugs.length === 0) continue;
    const size = gzipSync(read(url)).length;
    for (const slug of slugs) scenes[slug] = size;
    if (slugs.length > 1) errors.push(`${url} carries error scenes ${slugs.join('+')}`);
    if (size > ERROR_SCENE_BUDGET_BYTES)
      errors.push(
        `error scene ${slugs[0]} gzip ${size} B exceeds budget ${ERROR_SCENE_BUDGET_BYTES} B`,
      );
  }
  for (const url of entry)
    if (rigFiles.includes(url) || read(url).matchAll(ERROR_SCENE_PATTERN).next().done === false)
      errors.push(`${url} is in the entry and carries the error stage`);
  return { rig, scenes, errors };
}
/** Literal strings: this check matches text, so an identifier would not survive minification. */
export const FORBIDDEN = [
  'cmdk-',
  'getRowModel',
  'measureElement',
  'scan-display:render',
  'SCAN_DISPLAY_DENSITY',
  WB_SHELL_MARKER,
  PRINT_DESIGNS_MARKER,
  PRINT_DESIGN_MARKER,
  BRAND_MOTION_MARKER,
  SCREEN_STAGE_MARKER,
  SCREEN_RIG_MARKER,
] as const;

/** The chunks carrying the print engine and their gzip total, and each design's chunk against its own budget. */
export function printRegistryAssets(
  read: (url: string) => string,
  files: readonly string[],
): { files: string[]; designs: Record<string, number>; total: number; errors: string[] } {
  const js = files.filter((f) => f.endsWith('.js'));
  const hits = js.filter((f) => read(f).includes(PRINT_DESIGNS_MARKER));
  const total = hits.reduce((sum, url) => sum + gzipSync(read(url)).length, 0);
  const errors =
    total > PRINT_ENGINE_BUDGET_BYTES
      ? [`print engine gzip ${total} B exceeds budget ${PRINT_ENGINE_BUDGET_BYTES} B`]
      : [];
  for (const url of hits) {
    const ids = [
      ...new Set([...read(url).matchAll(/print-design-module:([a-z0-9-]+)/g)].map((m) => m[1])),
    ];
    if (ids.length > 0) errors.push(`${url} carries print design ${ids.join('+')} and the engine`);
  }
  const designs: Record<string, number> = {};
  for (const url of js.filter((f) => !hits.includes(f))) {
    const ids = new Set(
      [...read(url).matchAll(/print-design-module:([a-z0-9-]+)/g)].map((m) => m[1]),
    );
    if (ids.size === 0) continue;
    const size = gzipSync(read(url)).length;
    const name = [...ids].join('+');
    designs[name] = size;
    if (size > PRINT_DESIGN_BUDGET_BYTES)
      errors.push(
        `print design ${name} gzip ${size} B exceeds budget ${PRINT_DESIGN_BUDGET_BYTES} B`,
      );
  }
  return { files: hits, designs, total, errors };
}
/** The files of a tool route that carry the print registry: none may, the designer loads it with print mode. */
export function toolPrintRegistry(
  read: (url: string) => string,
  files: readonly string[],
): string[] {
  return files
    .filter((f) => f.endsWith('.js') && read(f).includes(PRINT_DESIGNS_MARKER))
    .map((f) => `${f} carries the print registry`);
}
/**
 * The screen stage, its rig extension and the screen scenes are lazy chunks behind screen-stage/slot.tsx. There is no byte
 * budget (owner decision): placement is what is checked. None is in an entry (the console, /scan), none shares a chunk with
 * an error scene or the error rig, and each screen scene has a chunk of its own. A build without them (no scene yet,
 * or nothing renders the slot) passes.
 */
export function screenStageAssets(
  read: (url: string) => string,
  files: readonly string[],
  entry: readonly string[],
): { stage: string[]; rig: string[]; scenes: Record<string, string>; errors: string[] } {
  const js = files.filter((f) => f.endsWith('.js'));
  const errors: string[] = [];
  const stage = js.filter((f) => read(f).includes(SCREEN_STAGE_MARKER));
  const rig = js.filter((f) => read(f).includes(SCREEN_RIG_MARKER));
  const scenes: Record<string, string> = {};
  for (const url of js) {
    const slugs = [
      ...new Set([...read(url).matchAll(SCREEN_SCENE_PATTERN)].map((m) => m[1] as string)),
    ];
    for (const slug of slugs) scenes[slug] = url;
    if (slugs.length > 1) errors.push(`${url} carries screen scenes ${slugs.join('+')}`);
    if (slugs.length > 0 && (stage.includes(url) || rig.includes(url)))
      errors.push(
        `${url} carries a screen scene with the stage or the rig: each scene is its own chunk`,
      );
  }
  const carries = (url: string) =>
    stage.includes(url) || rig.includes(url) || Object.values(scenes).includes(url);
  for (const url of entry)
    if (carries(url)) errors.push(`${url} is in the entry and carries the screen stage`);
  for (const url of js) {
    const text = read(url);
    const isError =
      text.includes(ERROR_RIG_MARKER) || text.matchAll(ERROR_SCENE_PATTERN).next().done === false;
    if (isError && carries(url))
      errors.push(
        `${url} carries the error stage and the screen stage: error pages load the base rig only`,
      );
  }
  return { stage, rig, scenes, errors };
}

/** The scan entry also never pulls the SPA router tree or the e2e hook. */
export const SCAN_FORBIDDEN = [
  ...FORBIDDEN,
  'routeTree',
  '__passbookScan',
  ERROR_RIG_MARKER,
] as const;
/**
 * Lobby (the kiosk) and Marquee (the customer display) are lazy chunks of the scan entry, named
 * after their module (`kiosk-boot`, `customer-display`). With the chunks they import statically they
 * carry none of SCAN_FORBIDDEN: no motion, dust, scene or stage code (the import-graph twin is
 * src/web/ui/brand-mark-bundle.test.ts).
 */
const SCAN_LAZY_ENTRIES = ['kiosk-boot', 'customer-display'] as const;
/** The portal never pulls the SPA's router tree either. Its only on-demand motion is the brand motion chunk (shell/buddies.ts), never in the initial load. */
export const DEV_FORBIDDEN = [...FORBIDDEN, 'routeTree', ERROR_RIG_MARKER] as const;

/**
 * A marketing page's initial load (marketing/*.html), scripts and stylesheets, in gzip bytes. The
 * heaviest page (the door, with its CSS) measured 25.0 kB (gzip, 24,960 B); the budget is that plus about 10 %. No React, router or
 * console code belongs in them: they are plain pages with the Buddy drawing kit.
 */
export const MARKETING_BUDGET_BYTES = 31_000; // pricing measured 27,474 B in sweep 29
/** Literal strings: React's element symbol and the router tree mark a bundle that pulled either in. */
export const MARKETING_FORBIDDEN = [
  ...DEV_FORBIDDEN,
  'react.transitional.element',
  'react.element',
  '@tanstack',
] as const;

/** A scan lazy entry's chunks must exist (a rename must not pass unchecked) and carry no SCAN_FORBIDDEN marker. */
export function scanLazyErrors(
  read: (url: string) => string,
  initial: string[],
  name: string,
): { count: number; errors: string[] } {
  const files = staticIslandAssets(read, initial, name);
  const errors: string[] = [];
  if (files.length === 0) errors.push(`scan ${name}: no chunk found, nothing checked`);
  for (const url of files)
    for (const marker of SCAN_FORBIDDEN)
      if (read(url).includes(marker)) errors.push(`${url} (scan ${name}) contains ${marker}`);
  return { count: files.length, errors };
}

export function initialAssets(html: string, stylesheets = false): string[] {
  const urls = [
    ...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g),
    ...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g),
    ...(stylesheets ? html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g) : []),
  ].map((m) => m[1] ?? '');
  return urls.filter(Boolean);
}

/**
 * The files a lazy island pulls on top of the initial load: its loader chunk (`name-<hash>.js`,
 * named in one of the initial scripts) and the `__vite__mapDeps` list Vite writes into it. `read`
 * takes `/assets/x.js` style urls.
 */
export function islandAssets(
  read: (url: string) => string,
  initial: readonly string[],
  name: string,
): string[] {
  const loader = new RegExp(`(?:^|[/"'])(${name}-[\\w-]+\\.js)`);
  const entry = initial.map((url) => loader.exec(read(url))?.[1]).find((file) => file);
  if (!entry) return [];
  const url = `/assets/${entry}`;
  const list = /m\.f=(\[[^\]]*\])/.exec(read(url))?.[1];
  const deps = list ? (JSON.parse(list) as string[]).map((d) => `/${d}`) : [];
  const skip = new Set(initial);
  return [...new Set([url, ...deps])].filter((u) => !skip.has(u));
}

/**
 * An island that has no dynamic imports of its own: its chunk, the shared chunks it imports
 * statically (read from the minified `from"./x.js"`), and its stylesheet, which the initial scripts
 * name in a `__vite__mapDeps` list. Nothing the initial load already has.
 */
export function staticIslandAssets(
  read: (url: string) => string,
  initial: readonly string[],
  name: string,
): string[] {
  const skip = new Set(initial);
  const [chunk] = islandAssets(read, initial, name);
  if (!chunk) return [];
  const seen = new Set<string>();
  const walk = (url: string) => {
    if (seen.has(url) || skip.has(url)) return;
    seen.add(url);
    for (const m of read(url).matchAll(/(?:from|import)\s*"\.\/([\w.-]+\.js)"/g))
      walk(`/assets/${m[1]}`);
  };
  walk(chunk);
  const css = new RegExp(`assets/(${name}-[\\w-]+\\.css)`);
  for (const url of initial) {
    const file = css.exec(read(url))?.[1];
    if (file) seen.add(`/assets/${file}`);
  }
  return [...seen];
}

/**
 * A tool route's own weight: the chunk carrying its `wb-tool-<stem>` class, and everything the
 * route's loader lists for it (`__vite__mapDeps`: the chunk, its static imports, its stylesheets; the
 * loader may pick a renamed export with `.then(e=>e.t)` when other chunks import the same one),
 * minus what `skip` (the entry, the shell and the bench) already loads.
 */
export function toolAssets(
  read: (url: string) => string,
  files: readonly string[],
  skip: ReadonlySet<string>,
  stem: string,
): { files: string[]; errors: string[] } {
  const marker = `${WB_TOOL_MARKER}${stem}`;
  const scripts = files.filter((f) => f.endsWith('.js') && read(f).includes(marker));
  if (scripts.length !== 1)
    return { files: [], errors: [`${marker}: ${scripts.length} chunks carry it, want 1`] };
  const base = (scripts[0] as string).replace(/^\/assets\//, '');
  const loader = new RegExp(
    `import\\(["'\`]\\./${base.replace('.', '\\.')}["'\`]\\)(?:\\.then\\([^)]*\\))?,__vite__mapDeps\\(\\[([\\d,]+)\\]\\)`,
  );
  for (const f of files) {
    if (!f.endsWith('.js')) continue;
    const text = read(f);
    const indexes = loader.exec(text)?.[1];
    const deps = /m\.f=(\[[^\]]*\])/.exec(text)?.[1];
    if (!indexes || !deps) continue;
    const list = JSON.parse(deps) as string[];
    const urls = indexes.split(',').map((i) => `/${list[Number(i)]}`);
    return { files: urls.filter((u) => !skip.has(u)), errors: [] };
  }
  return { files: [], errors: [`${marker}: no loader lists ${base}`] };
}

export function checkBundle(
  read: (url: string) => string,
  html: string,
  budget: number,
  forbidden: readonly string[] = FORBIDDEN,
  stylesheets = false,
): { total: number; errors: string[] } {
  const errors: string[] = [];
  let total = 0;
  for (const url of initialAssets(html, stylesheets)) {
    const body = read(url);
    total += gzipSync(body).length;
    for (const marker of forbidden) {
      if (body.includes(marker)) errors.push(`${url} contains ${marker}`);
    }
    if (WB_CHUNK.test(url)) errors.push(`${url} is a Workbench chunk`);
  }
  if (budget > 0 && total > budget)
    errors.push(`initial gzip ${total} B exceeds budget ${budget} B`);
  return { total, errors };
}

if (import.meta.main) {
  const runs = [
    { name: 'initial', page: 'index.html', budget: BUDGET_BYTES, forbidden: FORBIDDEN },
    {
      name: 'scan initial',
      page: 'scan.html',
      budget: SCAN_BUDGET_BYTES,
      forbidden: SCAN_FORBIDDEN,
    },
    {
      name: 'developers initial',
      page: 'developers.html',
      budget: DEV_BUDGET_BYTES,
      forbidden: DEV_FORBIDDEN,
      stylesheets: true,
    },
    ...['index', 'features', 'door', 'blueprints', 'build', 'pricing', 'access', 'legal'].map(
      (page) => ({
        name: `marketing ${page}`,
        page: `marketing/${page}.html`,
        budget: MARKETING_BUDGET_BYTES,
        forbidden: MARKETING_FORBIDDEN,
        stylesheets: true,
      }),
    ),
  ];
  let failed = false;
  for (const run of runs) {
    const html = readFileSync(join(dist, run.page), 'utf8');
    const { total, errors } = checkBundle(
      (url) => readFileSync(join(dist, url.replace(/^\//, '')), 'utf8'),
      html,
      run.budget,
      run.forbidden,
      'stylesheets' in run,
    );
    process.stdout.write(`${run.name} gzip: ${total} B\n`);
    if (errors.length > 0) {
      process.stderr.write(`${errors.join('\n')}\n`);
      failed = true;
    }
  }
  const read = (url: string) => readFileSync(join(dist, url.replace(/^\//, '')), 'utf8');
  const scanInitial = initialAssets(readFileSync(join(dist, 'scan.html'), 'utf8'));
  for (const name of SCAN_LAZY_ENTRIES) {
    const { count, errors } = scanLazyErrors(read, scanInitial, name);
    process.stdout.write(`scan ${name} (${count} files)\n`);
    if (errors.length > 0) {
      process.stderr.write(`${errors.join('\n')}\n`);
      failed = true;
    }
  }
  const initial = initialAssets(readFileSync(join(dist, 'developers.html'), 'utf8'), true);
  const islands: {
    label: string;
    name: string;
    budget: number;
    forbidden?: readonly string[];
    /** The island imports its pieces statically (no dynamic imports of its own to read them from). */
    statics?: boolean;
  }[] = [
    {
      label: 'developers search island',
      name: 'palette-island',
      budget: DEV_SEARCH_BUDGET_BYTES,
      statics: true,
      // The palette is cmdk; everything else the portal keeps out stays out.
      forbidden: DEV_FORBIDDEN.filter((m) => m !== 'cmdk-'),
    },
  ];
  for (const { label, name, budget, forbidden = DEV_FORBIDDEN, statics } of islands) {
    const files = (statics ? staticIslandAssets : islandAssets)(read, initial, name);
    let total = 0;
    for (const url of files) {
      const body = read(url);
      total += gzipSync(body).length;
      for (const marker of forbidden)
        if (body.includes(marker)) {
          process.stderr.write(`${url} contains ${marker}\n`);
          failed = true;
        }
    }
    process.stdout.write(`${label} gzip: ${total} B (${files.length} files)\n`);
    if (files.length === 0 || total > budget) {
      process.stderr.write(
        files.length === 0
          ? `${label}: no entry found in the portal scripts\n`
          : `${label} gzip ${total} B exceeds budget ${budget} B\n`,
      );
      failed = true;
    }
  }
  const assets = readdirSync(join(dist, 'assets')).map((f) => `/assets/${f}`);
  const entry = initialAssets(readFileSync(join(dist, 'index.html'), 'utf8'), true);
  const shell = markedAssets(read, assets, entry, WB_SHELL_MARKER);
  const shellTotal = shell.files.reduce((sum, url) => sum + gzipSync(read(url)).length, 0);
  process.stdout.write(`workbench shell gzip: ${shellTotal} B (${shell.files.length} files)\n`);
  const shellErrors = [...shell.errors];
  if (shellTotal > WB_SHELL_BUDGET_BYTES)
    shellErrors.push(
      `workbench shell gzip ${shellTotal} B exceeds budget ${WB_SHELL_BUDGET_BYTES} B`,
    );
  if (shellErrors.length > 0) {
    process.stderr.write(`${shellErrors.join('\n')}\n`);
    failed = true;
  }
  const gz = (urls: readonly string[]) =>
    urls.reduce((sum, url) => sum + gzipSync(read(url)).length, 0);
  const host = namedAssets(read, assets, entry, WB_HOST_CHUNK);
  const hostTotal = gz(host.files);
  process.stdout.write(`workbench host gzip: ${hostTotal} B (${host.files.length} files)\n`);
  const benchErrors = [...host.errors];
  if (hostTotal > WB_HOST_BUDGET_BYTES)
    benchErrors.push(`workbench host gzip ${hostTotal} B exceeds budget ${WB_HOST_BUDGET_BYTES} B`);
  const loaded = new Set([...entry, ...shell.files]);
  const bench = namedAssets(read, assets, [...loaded], WB_BENCH_CHUNK);
  const benchTotal = gz(bench.files);
  process.stdout.write(`workbench bench gzip: ${benchTotal} B (${bench.files.length} files)\n`);
  benchErrors.push(...bench.errors);
  if (benchTotal > WB_BENCH_BUDGET_BYTES)
    benchErrors.push(
      `workbench bench gzip ${benchTotal} B exceeds budget ${WB_BENCH_BUDGET_BYTES} B`,
    );
  const kit = namedAssets(read, assets, [...loaded, ...bench.files], WB_KIT_CHUNK);
  const kitTotal = gz(kit.files);
  process.stdout.write(`workbench kit gzip: ${kitTotal} B (${kit.files.length} files)\n`);
  benchErrors.push(...kit.errors);
  if (kitTotal > WB_KIT_BUDGET_BYTES)
    benchErrors.push(`workbench kit gzip ${kitTotal} B exceeds budget ${WB_KIT_BUDGET_BYTES} B`);
  for (const [stem, limit] of Object.entries(WB_TOOLS_MEASURED)) {
    const tool = toolAssets(read, assets, new Set([...loaded, ...bench.files, ...kit.files]), stem);
    const total = gz(tool.files);
    process.stdout.write(`workbench tool ${stem} gzip: ${total} B (${tool.files.length} files)\n`);
    benchErrors.push(...tool.errors);
    benchErrors.push(
      ...toolPrintRegistry(read, tool.files).map((e) => `workbench tool ${stem}: ${e}`),
    );
    if (total > limit)
      benchErrors.push(`workbench tool ${stem} gzip ${total} B exceeds budget ${limit} B`);
  }
  if (benchErrors.length > 0) {
    process.stderr.write(`${benchErrors.join('\n')}\n`);
    failed = true;
  }
  const print = printRegistryAssets(read, assets);
  process.stdout.write(`print engine gzip: ${print.total} B (${print.files.length} files)\n`);
  for (const [name, size] of Object.entries(print.designs))
    process.stdout.write(`print design ${name} gzip: ${size} B\n`);
  const [largest] = Object.entries(print.designs).sort(([, a], [, b]) => b - a);
  if (largest) process.stdout.write(`largest print design ${largest[0]} gzip: ${largest[1]} B\n`);
  if (print.errors.length > 0) {
    process.stderr.write(`${print.errors.join('\n')}\n`);
    failed = true;
  }
  const tour = namedAssets(read, assets, entry, TOUR_CHUNK);
  const tourTotal = gz(tour.files);
  process.stdout.write(`tour engine gzip: ${tourTotal} B (${tour.files.length} files)\n`);
  if (tourTotal > TOUR_BUDGET_BYTES)
    tour.errors.push(`tour engine gzip ${tourTotal} B exceeds budget ${TOUR_BUDGET_BYTES} B`);
  if (tour.errors.length > 0) {
    process.stderr.write(`${tour.errors.join('\n')}\n`);
    failed = true;
  }
  const motion = brandMotionAssets(
    read,
    assets,
    entry,
    BRAND_MOTION_MARKER,
    brandMotionPlacements(join(root, 'src/web')),
  );
  const motionTotal = gz(motion.files);
  process.stdout.write(
    motion.present
      ? `brand motion gzip: ${motionTotal} B (${motion.files.length} files)\n`
      : 'brand motion: absent\n',
  );
  if (motionTotal > BRAND_MOTION_BUDGET_BYTES)
    motion.errors.push(
      `brand motion gzip ${motionTotal} B exceeds budget ${BRAND_MOTION_BUDGET_BYTES} B`,
    );
  if (motion.errors.length > 0) {
    process.stderr.write(`${motion.errors.join('\n')}\n`);
    failed = true;
  }
  const stage = errorStageAssets(read, assets, entry);
  process.stdout.write(`error stage rig gzip: ${stage.rig} B\n`);
  for (const [slug, size] of Object.entries(stage.scenes))
    process.stdout.write(`error scene ${slug} gzip: ${size} B\n`);
  if (stage.errors.length > 0) {
    process.stderr.write(`${stage.errors.join('\n')}\n`);
    failed = true;
  }
  const screen = screenStageAssets(read, assets, [...entry, ...scanInitial]);
  process.stdout.write(
    `screen stage: ${screen.stage.length} stage, ${screen.rig.length} rig, ${Object.keys(screen.scenes).length} scenes (no byte budget)\n`,
  );
  if (screen.errors.length > 0) {
    process.stderr.write(`${screen.errors.join('\n')}\n`);
    failed = true;
  }
  // Google and Samsung stay dark in every deployable Worker (docs/design/wallet-providers/e2e-release.md).
  const release = e2eReleaseProblems(join(root, 'dist/wallet'));
  process.stdout.write(`worker e2e release: ${release.length === 0 ? 'absent' : 'present'}\n`);
  if (release.length > 0) {
    process.stderr.write(`${release.join('\n')}\n`);
    failed = true;
  }
  if (failed) process.exit(1);
}
