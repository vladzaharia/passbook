import { startBuddy } from '../buddy/index.ts';
import '../styles/page-pricing.css';
import { trustedHtml } from '../trusted-html.ts';
import { autoUpListed, type PricingCatalog, toCatalog } from './pricing-model.ts';
import { addonsHtml, eventHtml, type Icons, plansHtml, tableHtml } from './pricing-render.ts';

startBuddy();

const $ = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
const set = (id: string, html: string) => {
  const el = $(id);
  if (el) el.innerHTML = trustedHtml(html);
};
const blank: Icons = { plan: () => '', row: () => '', accent: () => 'var(--accent)' };

async function icons(): Promise<Icons> {
  try {
    const g = await import('../../../generated/plan-icons.ts');
    return {
      plan: (k) => (k ? (g.PLAN_ICONS[k]?.svg ?? '') : ''),
      row: (k) => g.ROW_ICONS[k]?.svg ?? g.PLAN_ICONS[k]?.svg ?? '',
      accent: (k) => (k ? (g.PLAN_ICONS[k]?.accent ?? 'var(--accent)') : 'var(--accent)'),
    };
  } catch {
    return blank;
  }
}

function wire(): void {
  const plans = $('plans');
  for (const i of document.querySelectorAll<HTMLInputElement>('input[name=billing]'))
    i.addEventListener('change', () => {
      plans?.setAttribute('data-billing', i.value);
      plans?.classList.remove('rolling');
      void plans?.offsetWidth;
      plans?.classList.add('rolling');
    });
  const cmp = document.querySelector<HTMLElement>('.cmp');
  cmp?.addEventListener('click', (e) => {
    const t = e.target as Element;
    const h = t.closest<HTMLButtonElement>('.ah button');
    if (h) {
      const body = h.closest('tbody');
      const open = body?.getAttribute('data-open') !== 'false';
      body?.setAttribute('data-open', String(!open));
      h.setAttribute('aria-expanded', String(!open));
    }
    const r = t.closest<HTMLButtonElement>('.rb');
    if (r && cmp) {
      cmp.dataset.sel = r.dataset.c ?? '1';
      for (const b of cmp.querySelectorAll('.rb')) b.setAttribute('aria-pressed', String(b === r));
    }
  });
  $('open-all')?.addEventListener('click', (e) => {
    const b = e.currentTarget as HTMLElement;
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    for (const t of document.querySelectorAll('.cmp tbody.ar')) {
      t.setAttribute('data-open', String(on));
      t.querySelector('button')?.setAttribute('aria-expanded', String(on));
    }
  });
}

async function boot(): Promise<void> {
  let pub: PricingCatalog;
  try {
    const res = await fetch('/api/v1/catalog');
    if (!res.ok) throw new Error(String(res.status));
    pub = (await res.json()) as PricingCatalog;
  } catch {
    for (const id of ['plans-body', 'table-body', 'addons-body', 'event-body', 'est'])
      set(id, '<p class="p-fail">Prices did not load. Reload, or request access.</p>');
    return;
  }
  const { withLiveCodeRows } = await import('./pricing-livecode.ts');
  const c = withLiveCodeRows(toCatalog(pub));
  const ic = await icons();
  set('plans-body', plansHtml(c, ic));
  const au = $('autoup');
  if (au) au.hidden = !autoUpListed(pub);
  set('table-body', tableHtml(c, ic));
  set('addons-body', addonsHtml(c, ic));
  set('event-body', eventHtml(c));
  wire();
  const est = $('est');
  if (est) {
    const { mountEstimator } = await import('./pricing-estimator.ts');
    mountEstimator(est, c, ic);
  }
  requestAnimationFrame(() => {
    for (const e of document.querySelectorAll('.reveal')) e.classList.add('in');
  });
}

void boot();
