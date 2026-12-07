// Part of `npm run gen` (build-brand-marks.ts): the brand marks that pass art draws, as the shape nodes
// the compositor paints (src/passkit/art/draw-node.ts), in src/generated/brand-marks/wallet-nodes.ts.
// Paths come out in absolute M L H V A Z only: the compositor's flattener takes nothing else.
import type { LiveCodeNode } from '../src/shared/live-code-mark-paint.ts';

/** The brands drawn on issued passes, from each one's mono form. */
export const WALLET_MARK_IDS = ['truetag'] as const;

const TOKEN = /[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g;
const fmt = (n: number) => String(Number(n.toFixed(4)));

/** Rewrites relative m, l, h and v as absolute; throws on any command the compositor cannot flatten. */
export function absolutePath(d: string): string {
  const tok = d.match(TOKEN) ?? [];
  const out: string[] = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let i = 0;
  let cmd = '';
  const num = () => {
    const v = Number(tok[i++]);
    if (!Number.isFinite(v)) throw new Error(`Bad number in mark path: ${d.slice(0, 24)}`);
    return v;
  };
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i] as string)) cmd = tok[i++] as string;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      out.push('Z');
      x = sx;
      y = sy;
      continue;
    }
    if (C === 'M' || C === 'L') {
      x = num() + (rel ? x : 0);
      y = num() + (rel ? y : 0);
      out.push(`${C}${fmt(x)} ${fmt(y)}`);
      if (C === 'M') {
        sx = x;
        sy = y;
        cmd = rel ? 'l' : 'L';
      }
    } else if (C === 'H') {
      x = num() + (rel ? x : 0);
      out.push(`H${fmt(x)}`);
    } else if (C === 'V') {
      y = num() + (rel ? y : 0);
      out.push(`V${fmt(y)}`);
    } else if (cmd === 'A') {
      const a = [num(), num(), num(), num(), num()];
      x = num();
      y = num();
      out.push(`A${a.map(fmt).join(' ')} ${fmt(x)} ${fmt(y)}`);
    } else
      throw new Error(`Wallet mark paths take M L H V A Z (and relative m l h v); got ${cmd}.`);
  }
  return out.join('');
}

const camel = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const SKIP = new Set(['xmlns', 'class', 'viewBox']);
const attrs = (tag: string): Record<string, string | number> => {
  const a: Record<string, string | number> = {};
  for (const m of tag.matchAll(/ ([a-zA-Z:-]+)="([^"]*)"/g)) {
    const [, name, value] = m as unknown as [string, string, string];
    if (SKIP.has(name) || name.startsWith('data-')) continue;
    const n = Number(value);
    a[camel(name)] = value !== '' && Number.isFinite(n) ? n : value;
  }
  return a;
};

/**
 * A mono mark's svg as one group (the root's presentation attributes) of path nodes. Only paths and a
 * 24 unit view box: the compositor draws the mark on that grid.
 */
export function walletNodes(svg: string, id: string): LiveCodeNode[] {
  const root = svg.match(/^<svg[^>]*>/)?.[0];
  if (!root?.includes('viewBox="0 0 24 24"'))
    throw new Error(`${id} mono needs a 24 unit view box`);
  const body = svg.slice(root.length).replace(/<\/svg>\s*$/, '');
  const kids: LiveCodeNode[] = [];
  for (const m of body.matchAll(/<([a-zA-Z]+)[^>]*>/g)) {
    const [tag, name] = m as unknown as [string, string];
    if (name !== 'path') throw new Error(`${id} mono may hold paths only; got <${name}>`);
    const a = attrs(tag);
    a.d = absolutePath(String(a.d));
    kids.push({ tag: 'path', a });
  }
  return [{ tag: 'g', a: attrs(root), kids }];
}

/** The generated module's text. */
export function walletNodesFile(
  header: string,
  marks: Record<string, { mono: string | null }>,
): string {
  const nodes = Object.fromEntries(
    WALLET_MARK_IDS.map((id) => {
      const mono = marks[id]?.mono;
      if (!mono) throw new Error(`brand "${id}" has no mono mark for pass art`);
      return [id, walletNodes(mono, id)];
    }),
  );
  return `${header}
// Pass art's brand marks as shape nodes (tools/brand-marks-wallet.ts). Pass art imports only this module.
import type { LiveCodeNode } from '../../shared/live-code-mark-paint.ts';

export const WALLET_MARK_NODES: { readonly truetag: readonly LiveCodeNode[] } = ${JSON.stringify(nodes, null, 2)};
`;
}
