import { unexpected } from './group-dto.ts';
import { failure, ok, type Req } from './pocket-http.ts';
import { ID } from './registry.ts';
import type { Routes } from './routes.ts';
import { IdpError } from './types.ts';

const PAGES = 10;

/** Groups that exist in Polaris ID under an exact name. Names are unique there, so at most one. */
export async function exactHit(r: Routes, req: Req, name: string): Promise<string | null> {
  const ids: string[] = [];
  let complete = false;
  for (let page = 1; page <= PAGES; page++) {
    const res = await req('GET', r.groupSearch(name, page));
    if (!ok(res)) throw failure(res);
    const data = (res.body as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) throw unexpected();
    for (const g of data as { id?: unknown; name?: unknown }[]) {
      if (typeof g?.id !== 'string' || !ID.test(g.id) || typeof g.name !== 'string')
        throw unexpected();
      if (g.name === name) ids.push(g.id);
    }
    if (data.length < 100) {
      complete = true;
      break;
    }
  }
  // A full last page proves nothing: an exact group may sit beyond it, so absence is not decided.
  if (!complete && ids.length === 0)
    throw new IdpError('IDP_UPSTREAM', 'The group search was cut short; absence is not proven.');
  if (ids.length > 1) throw new IdpError('IDP_CONFLICT', 'The group name is not unique.');
  return ids[0] ?? null;
}

/** Each alias group by name: whether it exists, and whether `allowed` (the client's group ids) holds it. */
export async function aliasStates(
  r: Routes,
  req: Req,
  names: string[],
  allowed: readonly string[],
): Promise<{ name: string; exists: boolean; allowed: boolean }[]> {
  const out = [];
  for (const name of names) {
    const id = await exactHit(r, req, name);
    out.push({ name, exists: id !== null, allowed: id !== null && allowed.includes(id) });
  }
  return out;
}

/** The ids of the alias groups that exist. An alias that does not exist yet is simply absent. */
export async function aliasIds(r: Routes, req: Req, names: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const name of names) {
    const id = await exactHit(r, req, name);
    if (id !== null) out.push(id);
  }
  return out;
}
