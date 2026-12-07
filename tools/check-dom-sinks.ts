// Shipped web code runs under `style-src 'self'` and Trusted Types (public/_headers, platform/security-headers.ts):
// an HTML string sink throws and an injected <style> or style attribute is refused. jsdom enforces neither, so
// this reads the source. Run in `npm run check:rules`. CSSOM writes (`el.style.x = …`, `setProperty`) and classes
// are fine; svg goes through ui/svg-markup.tsx or createElementNS (ui/error-stage/host.ts for the error scenes).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
export const ROOTS = ['src/web', 'assets/error-scenes'];
const SOURCE = /\.(?:ts|tsx|js|mjs)$/;
const SKIP = /\.test\.tsx?$|\.d\.ts$/;

export const SINKS: { id: string; re: RegExp; why: string }[] = [
  {
    id: 'html',
    re: /\.(?:inner|outer)HTML\s*\+?=(?!=)|\binsertAdjacentHTML\s*\(|\bDOMParser\b|\bcreateContextualFragment\s*\(|\bdocument\.write(?:ln)?\s*\(|\bdangerouslySetInnerHTML\b/,
    why: 'an HTML string sink (Trusted Types throws): build nodes, or svg through ui/svg-markup.tsx',
  },
  {
    id: 'style-element',
    re: /\bcreateElement(?:NS)?\s*\([^)]*['"`]style['"`]\s*\)/,
    why: 'an injected <style> (style-src refuses it): put the rules in a stylesheet file',
  },
  {
    id: 'style-attribute',
    re: /\bsetAttribute(?:NS)?\s*\([^)]*['"`]style['"`]\s*,/,
    why: 'a style attribute (style-src refuses it): use a class or style.setProperty',
  },
  {
    id: 'style-string',
    re: /\.cssText\s*\+?=(?!=)|\.style\s*=\s*['"`]/,
    why: 'a style string: write properties with style.setProperty or use a class',
  },
  {
    id: 'policy',
    re: /\bcreatePolicy\s*\(/,
    why: 'a Trusted Types policy: only the policy files make one, and the CSP lists each by name',
  },
];

/** Where a sink is allowed, and why. A path ending in `/` covers the folder. */
export const ALLOW: { path: string; ids: string[]; why: string }[] = [
  {
    path: 'src/web/marketing/',
    ids: ['html'],
    why: 'the public site has its own CSP and policy, through marketing/trusted-html.ts',
  },
  { path: 'src/web/marketing/trusted-html.ts', ids: ['policy'], why: 'passbook-marketing' },
  { path: 'src/web/lib/turnstile-script.ts', ids: ['policy'], why: 'passbook-turnstile' },
  { path: 'src/web/portal/save-client.ts', ids: ['policy'], why: 'passbook-save' },
  { path: 'src/web/lib/trusted-worker-url.ts', ids: ['policy'], why: 'passbook-worker on /scan' },
  {
    path: 'src/web/developers/ui/code.tsx',
    ids: ['html'],
    why: 'code highlighted at build from the repo spec, escaped per token',
  },
  {
    path: 'src/web/developers/guide/view.tsx',
    ids: ['html'],
    why: 'a lifecycle diagram drawn at build from the repo',
  },
];

const allowed = (rel: string, id: string) =>
  ALLOW.some(
    (a) => a.ids.includes(id) && (a.path.endsWith('/') ? rel.startsWith(a.path) : rel === a.path),
  );
const COMMENT = /^\s*(?:\/\/|\/\*|\*)/;

/** `file:line: id: why` for each blocked sink in one file's text. */
export function findSinks(rel: string, text: string): string[] {
  return text.split('\n').flatMap((line, i) => {
    if (COMMENT.test(line)) return [];
    return SINKS.filter((s) => s.re.test(line) && !allowed(rel, s.id)).map(
      (s) => `${rel}:${i + 1}: ${s.id}: ${s.why}\n    ${line.trim()}`,
    );
  });
}

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (SOURCE.test(name) && !SKIP.test(name)) yield path;
  }
}

/** Every blocked sink under ROOTS, and each ALLOW entry that names no file. */
export function scan(cwd = root): { found: string[]; stale: string[] } {
  const found = ROOTS.flatMap((r) =>
    [...sources(join(cwd, r))].flatMap((f) =>
      findSinks(relative(cwd, f).split('\\').join('/'), readFileSync(f, 'utf8')),
    ),
  );
  const stale = ALLOW.filter((a) => !existsSync(join(cwd, a.path))).map((a) => a.path);
  return { found, stale };
}

if (import.meta.main) {
  const { found, stale } = scan();
  for (const f of found) console.error(f);
  for (const p of stale) console.error(`check-dom-sinks: ALLOW names ${p}, which does not exist`);
  if (found.length || stale.length) {
    console.error(
      `check-dom-sinks: ${found.length} blocked sink(s). The production CSP refuses them; see the header of tools/check-dom-sinks.ts.`,
    );
    process.exit(1);
  }
  console.log('check-dom-sinks: ok');
}
