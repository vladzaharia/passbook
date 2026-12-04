/**
 * Radix hides what lies outside an open modal menu with aria-hidden, but its focusable controls
 * stay reachable for assistive tech. Marks every other child of <body> inert while `node` is
 * mounted; the returned function restores them. Elements already inert stay so.
 */
export function inertOutside(node: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  for (const el of Array.from(document.body.children)) {
    if (!(el instanceof HTMLElement) || el.contains(node) || el.inert) continue;
    el.inert = true;
    changed.push(el);
  }
  return () => {
    for (const el of changed) el.inert = false;
  };
}

/**
 * Marks everything inert except `keep` and their ancestors: from each kept element up to <body>,
 * every sibling that holds no kept element. A kept element under an ancestor that is already inert
 * stays inert. The returned function undoes only what this call set,
 * so nested calls restore in reverse order.
 */
export function inertExcept(keep: readonly Element[]): () => void {
  const changed: HTMLElement[] = [];
  const holds = (el: Element) => keep.some((k) => el.contains(k));
  for (const k of keep) {
    let node: Element | null = k;
    while (node && node !== document.body && node.parentElement) {
      for (const sib of Array.from(node.parentElement.children)) {
        if (sib === node || !(sib instanceof HTMLElement) || sib.inert || holds(sib)) continue;
        sib.inert = true;
        changed.push(sib);
      }
      node = node.parentElement;
    }
  }
  return () => {
    for (const el of changed) el.inert = false;
  };
}
