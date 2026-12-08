// Shipped web code runs under `style-src 'self'` and Trusted Types (public/_headers, platform/security-headers.ts):
// an HTML string sink throws and an injected <style> or style attribute is refused. jsdom enforces neither, so
// this reads the source. Run in `npm run check:rules`. CSSOM writes (`el.style.x = …`, `setProperty`) and classes
// are fine; svg goes through ui/svg-markup.tsx or createElementNS (ui/scene-rig/host.ts for the rig's scenes).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
export const ROOTS = [
  'src/web',
  'src/shared',
  'assets/error-scenes',
  'assets/scene-rig',
  'assets/screen-scenes',
  'public',
];
const SOURCE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const SKIP = /\.test\.[jt]sx?$|\.d\.ts$/;

export const SINKS: { id: string; re: RegExp; why: string }[] = [
  {
    id: 'html',
    re: /\.(?:inner|outer)HTML\s*\+?=(?!=)|\[\s*['"`](?:inner|outer)HTML['"`]\s*\]\s*\+?=(?!=)|\b(?:inner|outer)HTML\s*:|\bReflect\.set\s*\([^)]*['"`](?:inner|outer)HTML['"`]|\bsrcdoc\b|\b(?:set|parse)HTMLUnsafe\b|\binsertAdjacentHTML\b|\bDOMParser\b|\bcreateContextualFragment\b|\bdocument\.write(?:ln)?\s*\(|\bdangerouslySetInnerHTML\b/,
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
    re: /\bcreatePolicy\b/,
    why: 'a Trusted Types policy: only the policy files make one, and the CSP lists each by name',
  },
];

/** Where a sink is allowed, and why. A path ending in `/` covers the folder. */
export const ALLOW: { path: string; ids: string[]; why: string }[] = [
  ...[
    'buddy/mount.ts',
    'pages/access.ts',
    'pages/door.ts',
    'pages/livecode-mark.ts',
    'pages/pricing-estimator.ts',
    'pages/pricing.ts',
    'trusted-html.ts',
  ].map((f) => ({
    path: `src/web/marketing/${f}`,
    ids: ['html'],
    why: 'the public site has its own CSP and policy, through marketing/trusted-html.ts',
  })),
  { path: 'src/web/marketing/trusted-html.ts', ids: ['policy'], why: 'passbook-marketing' },
  {
    path: 'src/shared/contracts/',
    ids: ['style-string'],
    why: 'contracts run in the Worker too and never touch the DOM: `.style =` there is a data field',
  },
  { path: 'src/web/lib/turnstile-script.ts', ids: ['policy'], why: 'passbook-turnstile' },
  {
    path: 'src/shared/pass-offline.ts',
    ids: ['policy'],
    why: 'passbook-save, in the offline pass page',
  },
  { path: 'public/join.js', ids: ['policy'], why: 'passbook-turnstile on /join' },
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

/** Blanks comments (keeping newlines so line numbers hold) and leaves strings alone. */
export function stripComments(text: string): string {
  let out = '';
  let i = 0;
  let quote = '';
  while (i < text.length) {
    const c = text[i] as string;
    const n = text[i + 1];
    if (quote) {
      out += c;
      if (c === '\\' && n !== undefined) {
        out += n;
        i += 2;
        continue;
      }
      if (c === quote || (c === '\n' && quote !== '`')) quote = '';
      i++;
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else {
      if (c === '"' || c === "'" || c === '`') quote = c;
      out += c;
      i++;
    }
  }
  return out;
}

/** `file:line: id: why` for each blocked sink in one file's text. */
export function findSinks(rel: string, text: string): string[] {
  const code = stripComments(text);
  const lines = text.split('\n');
  return SINKS.filter((s) => !allowed(rel, s.id)).flatMap((s) => {
    const re = new RegExp(s.re.source, 'g');
    return [...code.matchAll(re)].map((m) => {
      const line = code.slice(0, m.index).split('\n').length;
      return `${rel}:${line}: ${s.id}: ${s.why}\n    ${(lines[line - 1] ?? '').trim()}`;
    });
  });
}

function* sources(dir: string): Generator<string> {
  if (!existsSync(dir)) return; // a root such as assets/screen-scenes exists only once its scenes do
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
