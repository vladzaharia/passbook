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
  select.addEventListener('change', () => {
    for (const row of root.querySelectorAll<HTMLElement>('.cl-item'))
      row.hidden = select.value !== '' && row.dataset.area !== select.value;
    for (const day of root.querySelectorAll<HTMLElement>('.cl-day'))
      day.hidden = !day.querySelector('.cl-item:not([hidden])');
  });
}
