import { estimate } from '@/shared/billing/preview/estimate.ts';
import type { RateUsage } from '@/shared/billing/rate/types.ts';
import { formatMinor } from '@/shared/catalog/format.ts';
import type { Addon, Catalog, CatalogPlan } from '@/shared/catalog/types.ts';
import { trustedHtml } from '../trusted-html.ts';
import { esc, ladder } from './pricing-model.ts';
import type { Icons } from './pricing-render.ts';

export const DOOR_ADDONS = ['desk-approvals', 'customer-screen', 'capacity-rules', 'staff-views'];

export interface PlanQuote {
  plan: CatalogPlan;
  ok: boolean;
  totalMinor: number;
  lines: { label: string; minor: number }[];
  /** Door features priced as add-ons on this plan; the rest it includes. */
  doorAddons: string[];
  nudge: string;
}

const rank = (c: Catalog, id: string): number => c.plans.find((p) => p.id === id)?.rank ?? 99;

/** What a month costs on one plan: C3b `estimate` with the ticked door features as add-ons or included. */
export const quote = (
  c: Catalog,
  plan: CatalogPlan,
  usage: RateUsage,
  door: string[],
): PlanQuote => {
  const addons: { id: string; quantity: number }[] = [];
  let ok = true;
  for (const id of door) {
    const a: Addon | undefined = c.addons.find((x) => x.id === id);
    if (!a || (a.includedFrom && rank(c, plan.id) >= rank(c, a.includedFrom))) continue;
    if (a.plans[plan.id]) addons.push({ id, quantity: 1 });
    else ok = false;
  }
  const hard = (['live_passes', 'passes_issued', 'emails'] as const).some((m) => {
    const t = plan.meters?.[m];
    return t?.kind === 'hard' && usage[m] > t.included;
  });
  if (hard || (plan.monthlyMinor === 0 && addons.length)) ok = false;
  const e = estimate(c, plan.id, usage, { addons });
  const names = new Map(c.addons.map((a) => [a.id, a.name]));
  const METER: Record<string, string> = {
    live_passes: 'Extra live passes',
    passes_issued: 'Extra passes issued',
    emails: 'Extra emails',
  };
  const lines = e.lines
    .filter((l) => l.kind !== 'addon_included')
    .map((l) => ({
      label:
        l.kind === 'plan'
          ? `${plan.name} plan`
          : l.kind === 'extra'
            ? (METER[l.meter ?? ''] ?? 'Extra')
            : (names.get(l.addonId ?? '') ?? l.kind),
      minor: l.amountMinor,
    }));
  const n = e.nudge ? c.plans.find((p) => p.id === e.nudge?.plan) : undefined;
  return {
    plan,
    ok,
    totalMinor: e.totalMinor,
    lines,
    doorAddons: addons.map((a) => a.id),
    nudge:
      n && e.nudge ? `${n.name} costs ${formatMinor(e.nudge.savesMinor)} less at this usage.` : '',
  };
};

const FIELDS: [keyof RateUsage, string, number][] = [
  ['live_passes', 'Live passes, busiest day', 1200],
  ['passes_issued', 'Passes issued a month', 8000],
  ['emails', 'Emails a month', 12000],
];

export function mountEstimator(root: HTMLElement, c: Catalog, ic: Icons): void {
  const plans = ladder(c).filter((p) => p.sellable);
  const door = DOOR_ADDONS.map((id) => c.addons.find((a) => a.id === id)).filter(
    (a): a is Addon => !!a && a.sellable && a.listed,
  );
  root.innerHTML = trustedHtml(
    `<form class="est-in" aria-label="Usage">${FIELDS.map(
      ([k, l, v]) =>
        `<label class="vs"><span>${l}</span><input type="number" inputmode="numeric" min="0" step="1" name="${k}" value="${v}"></label>`,
    ).join('')}${
      door.length
        ? `<fieldset class="est-door"><legend>At the door</legend>${door
            .map(
              (a) =>
                `<label class="ed"><input type="checkbox" name="door" value="${esc(a.id)}"><span class="ri-w">${ic.row(a.iconKey)}</span><span>${esc(a.name)}</span></label>`,
            )
            .join('')}</fieldset>`
        : ''
    }</form><div class="est-out" aria-live="polite"></div>`,
  );
  const out = root.querySelector<HTMLElement>('.est-out');
  const form = root.querySelector<HTMLFormElement>('form');
  let chosen = '';
  const render = () => {
    if (!out || !form) return;
    const fd = new FormData(form);
    const usage = Object.fromEntries(
      FIELDS.map(([k]) => [k, Math.max(0, Math.floor(Number(fd.get(k)) || 0))]),
    ) as unknown as RateUsage;
    const ticks = fd.getAll('door').map(String);
    const qs = plans.map((p) => quote(c, p, usage, ticks));
    const best = qs.filter((q) => q.ok).sort((a, b) => a.totalMinor - b.totalMinor)[0];
    const cur = qs.find((q) => q.plan.id === chosen && q.ok) ?? best;
    const max = Math.max(1, ...qs.filter((q) => q.ok).map((q) => q.totalMinor));
    const bars = qs
      .map((q) => {
        const on = q === cur;
        const w = q.ok ? Math.max(3, Math.round((q.totalMinor / max) * 100)) : 0;
        return `<button type="button" class="bar${on ? ' on' : ''}" data-p="${esc(q.plan.id)}" style="--pa:${ic.accent(q.plan.iconKey)};--w:${w}%" aria-pressed="${on}"${q.ok ? '' : ' disabled'}>${`<span class="ri-w">${ic.plan(q.plan.iconKey)}</span>`}<span class="bn">${esc(q.plan.name)}</span><span class="bt"><i></i></span><b>${q.ok ? formatMinor(q.totalMinor, { cents: q.totalMinor % 100 !== 0 }) : 'Over limit'}</b></button>`;
      })
      .join('');
    const lines = cur
      ? cur.lines
          .filter((l) => l.minor)
          .map(
            (l) =>
              `<div><dt>${esc(l.label)}</dt><dd>${formatMinor(l.minor, { cents: l.minor % 100 !== 0 })}</dd></div>`,
          )
          .join('')
      : '';
    out.innerHTML = trustedHtml(
      `<div class="best"><span class="ri-w">${cur ? ic.plan(cur.plan.iconKey) : ''}</span><div><h3>${cur ? esc(cur.plan.name) : 'Contact us'}</h3></div><div class="tot"><b>${cur ? formatMinor(cur.totalMinor, { cents: cur.totalMinor % 100 !== 0 }) : ''}</b><small>${cur ? 'a month' : ''}</small></div></div><dl class="bd">${lines}</dl><div class="bars" role="group" aria-label="Plan">${bars}</div><p class="est-note">${cur ? esc(cur.nudge) : 'Past All Access, Enterprise fits.'}</p>`,
    );
  };
  form?.addEventListener('input', render);
  out?.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('.bar');
    if (b?.dataset.p) {
      chosen = b.dataset.p;
      render();
    }
  });
  render();
}
