/**
 * The scene guard (01 4.2): the one exit every slot's output passes, whatever drew it. It checks the
 * text as drawn (after folding, wrapping and ellipsis), each pair of adjacent lines joined, the whole
 * slot joined, and every image ref, so a credential split across lines or a drawer that forgot the
 * guard still never reaches the scene.
 */
import { type Credentials, type GuardPlace, guard } from './guard.ts';
import type { Drawn } from './layout-types.ts';
import type { SceneItem } from './scene.ts';
import type { SlotType } from './schema-slots.ts';

function collect(
  items: readonly SceneItem[],
  texts: string[],
  refs: string[],
  sources: string[],
): void {
  for (const i of items) {
    if (i.type === 'text') {
      texts.push(i.runs.map((r) => r.text).join(''));
      // What the row said before unprintable characters became "?".
      const src = i.runs.find((r) => r.src !== undefined)?.src;
      if (src !== undefined) sources.push(src);
    } else if (i.type === 'image') refs.push(i.ref);
    else if (i.type === 'group' || i.type === 'clip') collect(i.items, texts, refs, sources);
  }
}

/** The print code is let through only where it is drawn on purpose. */
const placeOf = (type: SlotType): GuardPlace =>
  type === 'code' ? 'code' : type === 'typed' ? 'typed' : 'text';

/** True when nothing in the slot's output names a credential. */
export function sceneSafe(drawn: Drawn, type: SlotType, creds: Credentials): boolean {
  const texts: string[] = [];
  const refs: string[] = [];
  const sources: string[] = [];
  collect([...drawn.items, ...(drawn.top ?? [])], texts, refs, sources);
  const place = placeOf(type);
  const ok = (v: string, at: GuardPlace) => v.trim() === '' || guard(v, creds, at) !== undefined;
  const pairs = texts.slice(1).map((t, i) => `${texts[i]}${t}`);
  const joined = [...pairs, texts.join('')];
  return (
    texts.every((t) => ok(t, place)) &&
    joined.every((t) => ok(t, place)) &&
    sources.every((t) => ok(t, place)) &&
    refs.every((r) => ok(r, 'text'))
  );
}
