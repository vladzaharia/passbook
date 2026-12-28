/** A fragment that points into a closed group opens it (browsers do this for #id; this covers the rest). */
function openTarget(): void {
  const id = decodeURIComponent(location.hash.slice(1));
  const el = id ? document.getElementById(id) : null;
  let opened = false;
  for (let d = el?.closest('details'); d; d = d.parentElement?.closest('details') ?? null) {
    d.open = true;
    opened = true;
  }
  if (opened) el?.scrollIntoView();
}

/** The changelog's resource filter: a select that hides the rows of other resources, and opens a targeted notice's group. */
export function initChangelogFilter(): void {
  const select = document.querySelector<HTMLSelectElement>('[data-area-filter]');
  const root = select?.closest('[data-changelog]');
  if (document.querySelector('.cl-pre')) {
    openTarget();
    addEventListener('hashchange', openTarget);
  }
  if (!select || !root) return;
  select.hidden = false;
  const kind = () =>
    document.querySelector<HTMLInputElement>('input[name="kind"]:checked')?.id.slice(2) ?? 'All';
  const matchesKind = (row: HTMLElement, k: string) =>
    k === 'All' || (k === 'Breaking' ? row.dataset.gated === '1' : row.dataset.kind === k);
  /** Each fold counts the hidden lines the kind and resource filters leave visible, and goes when none do. */
  const refold = () => {
    const k = kind();
    for (const more of root.querySelectorAll<HTMLElement>('.cl-more')) {
      let n = 0;
      for (const row of more.querySelectorAll<HTMLElement>('.cl-item'))
        if (!row.hidden && matchesKind(row, k)) n += 1;
      const out = more.querySelector('[data-more-n]');
      if (out) out.textContent = String(n);
      more.hidden = n === 0;
    }
  };
  select.addEventListener('change', () => {
    for (const group of root.querySelectorAll<HTMLElement>('.cl-group')) {
      const hidden = select.value !== '' && group.dataset.area !== select.value;
      for (const row of group.querySelectorAll<HTMLElement>('.cl-item')) row.hidden = hidden;
    }
    for (const day of root.querySelectorAll<HTMLElement>('.cl-day'))
      day.hidden = !day.querySelector('.cl-item:not([hidden])');
    refold();
  });
  for (const radio of root.querySelectorAll('input[name="kind"]'))
    radio.addEventListener('change', refold);
}
