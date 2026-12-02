import { formatMinor } from '@/shared/catalog/format.ts';
import type { Catalog, CatalogPlan, LadderPlanId, MeterTerms } from '@/shared/catalog/types.ts';
import { LADDER } from '@/shared/catalog/types.ts';
import { formatCount } from '@/shared/format-count.ts';
import { accessHref, cellTexts, esc, ladder, SLUG } from './pricing-model.ts';

export type Icons = {
  plan: (key: string | null) => string;
  row: (key: string) => string;
  accent: (key: string | null) => string;
};

const num = formatCount;
const ico = (svg: string, cls: string): string =>
  `<span class="${cls}" aria-hidden="true">${svg}</span>`;

const meterOf = (
  p: CatalogPlan,
  id: 'live_passes' | 'passes_issued' | 'emails',
): MeterTerms | undefined => p.meters?.[id];
const included = (t?: MeterTerms): string =>
  !t || t.kind === 'agreed' ? '' : num(t.kind === 'review' ? t.upTo : t.included);

const extra = (t?: MeterTerms): string =>
  t?.kind === 'blocks'
    ? `<b>${formatMinor(t.blockMinor)}</b> per ${num(t.blockSize)} extra`
    : t?.kind === 'hard'
      ? 'Hard limit'
      : '';

const price = (p: CatalogPlan, y: boolean): string => {
  const m = y ? p.annualMinor : p.monthlyMinor;
  if (m === null) return '';
  if (!y) return m === 0 ? '$0' : formatMinor(m);
  return formatMinor(Math.round(m / 12), { cents: Math.round(m / 12) % 100 !== 0 });
};

/** Facts the card shows besides the three meters: rows by label. */
const rowFact = (c: Catalog, label: string, id: LadderPlanId): string => {
  const i = c.rows.findIndex((r) => r.label === label);
  return i < 0 ? '' : (cellTexts(c, c.rows)[i]?.[LADDER.indexOf(id)] ?? '');
};

export const plansHtml = (c: Catalog, ic: Icons): string => {
  const cards = ladder(c)
    .filter((p) => !p.quoted)
    .map((p, n) => {
      const id = p.id as LadderPlanId;
      const free = p.monthlyMinor === 0;
      const facts = [
        ['Live passes', included(meterOf(p, 'live_passes'))],
        ['Issued', included(meterOf(p, 'passes_issued'))],
        ['Emails', included(meterOf(p, 'emails'))],
        ['Scanners', rowFact(c, 'Scanners', id)],
        ['Templates', rowFact(c, 'Templates', id)],
        ['Team', rowFact(c, 'Team members', id)],
      ]
        .filter(([, v]) => v)
        .map(([k, v]) => `<li><span>${k}</span><b>${esc(v ?? '')}</b></li>`)
        .join('');
      const x = extra(meterOf(p, 'passes_issued'));
      const rec = id === 'standard';
      return `<article class="tk reveal${rec ? ' rec' : ''}" style="--pa:${ic.accent(p.iconKey)};--n:${n}" aria-labelledby="tk-${SLUG[id]}">
${ico(ic.plan(p.iconKey), 'tk-ico')}${rec ? '<span class="tag">Recommended</span>' : ''}
<h3 id="tk-${SLUG[id]}">${esc(p.name)}</h3>
<div class="tk-price"><span class="pm"><b>${price(p, false)}</b></span><span class="py"><b>${price(p, true)}</b></span></div>
<p class="tk-bill">${free ? 'Free' : '<span class="pm">a month</span><span class="py">a month, billed yearly</span>'}</p>
<a class="btn ${rec ? 'btn-primary' : 'btn-outline'}" href="${accessHref(id)}">Request access</a>
<ul class="tk-facts" aria-label="${esc(p.name)} allowances">${facts}${x ? `<li class="x"><span>Extra passes</span><span>${x}</span></li>` : ''}</ul>
</article>`;
    })
    .join('');
  const ent = c.plans.find((p) => p.id === 'enterprise');
  const entHtml = ent
    ? `<article class="tk tk-ent reveal" style="--pa:${ic.accent(ent.iconKey)}" aria-labelledby="tk-enterprise">${ico(ic.plan(ent.iconKey), 'tk-ico')}
<h3 id="tk-enterprise">Enterprise</h3><p class="tk-contact">Contact us</p>
<a class="btn btn-outline" href="${accessHref('enterprise')}">Contact us</a></article>`
    : '';
  return `<div class="tk-grid">${cards}</div>${entHtml}`;
};

const CHEV =
  '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 9 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export const tableHtml = (c: Catalog, ic: Icons): string => {
  const plans = ladder(c);
  const head = plans
    .map(
      (p, i) =>
        `<th scope="col" class="c${i}" style="--pa:${ic.accent(p.iconKey)}">${ico(ic.plan(p.iconKey), 'pt')}<span class="pn">${esc(p.name)}</span></th>`,
    )
    .join('');
  const listed = c.rows.filter((r) => r.listed);
  const texts = cellTexts(c, listed);
  const body = c.groups
    .map((g, gi) => {
      const rows = listed
        .map((r, i) => ({ r, t: texts[i] ?? [] }))
        .filter((x) => x.r.group === g.id);
      if (!rows.length) return '';
      const trs = rows
        .map(({ r, t }) => {
          const tds = t
            .map((txt, i) => {
              const cell = r.cells[LADDER[i] as LadderPlanId];
              const no = cell?.kind === 'no';
              const yes = cell?.kind === 'yes';
              const inner = yes
                ? '<svg class="ck" viewBox="0 0 24 24" role="img" aria-label="Included"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
                : no
                  ? '<span class="no" role="img" aria-label="Not included"></span>'
                  : `<span class="v">${esc(txt)}</span>`;
              return `<td class="c${i}" data-c="${i}">${inner}</td>`;
            })
            .join('');
          return `<tr class="r"><th scope="row"><div class="lab">${ico(ic.row(r.iconKey), 'ri')}<span class="lt">${esc(r.label)}</span></div></th>${tds}</tr>`;
        })
        .join('');
      return `<tbody class="ar" data-open="${gi === 0}"><tr class="ah"><th colspan="${plans.length + 1}" scope="colgroup"><button type="button" aria-expanded="${gi === 0}">${ico(ic.row(g.iconKey), 'ai')}<span class="an">${esc(g.label)}</span><span class="cnt">${rows.length}</span><span class="tg">${CHEV}</span></button></th></tr>${trs}</tbody>`;
    })
    .join('');
  const rail = plans
    .map(
      (p, i) =>
        `<button type="button" class="rb" data-c="${i}" style="--pa:${ic.accent(p.iconKey)}" aria-pressed="${i === 1}">${ico(ic.plan(p.iconKey), 'pi')}<span>${esc(p.name)}</span></button>`,
    )
    .join('');
  return `<div class="cmp" data-sel="1"><div class="cmp-rail" role="group" aria-label="Plan to show">${rail}</div><div class="tbl-wrap"><table class="cmp-t"><caption class="sr-only">Features by plan</caption><thead><tr><td class="c-lab"></td>${head}</tr></thead>${body}</table></div></div>`;
};

export const addonsHtml = (c: Catalog, ic: Icons): string => {
  const rows = c.addons
    .filter((a) => a.sellable && a.listed)
    .map((a) => {
      const on = (Object.entries(a.plans) as [LadderPlanId, { priceMinor: number }][])
        .filter(([id]) => SLUG[id])
        .map(
          ([id]) =>
            `<span class="pc" style="--pa:${ic.accent(id)}">${ico(ic.plan(id), 'pi')}${esc(c.plans.find((p) => p.id === id)?.name ?? id)}</span>`,
        )
        .join('');
      const prices = Object.values(a.plans).map((x) => x.priceMinor);
      const from = Math.min(...prices);
      return `<tr><th scope="row"><div class="lab">${ico(ic.row(a.iconKey), 'ri')}<span class="lt">${esc(a.name)}</span></div></th><td class="pr">${formatMinor(from)} <small>a month</small></td><td><div class="chips">${on}</div></td></tr>`;
    })
    .join('');
  return `<div class="tbl-wrap"><table class="tbl"><caption class="sr-only">Add-ons</caption><thead><tr><th scope="col">Add-on</th><th scope="col">Price</th><th scope="col">On</th></tr></thead><tbody>${rows}</tbody></table></div>`;
};

export const eventHtml = (c: Catalog): string => {
  const e = c.eventPass;
  const rows = e.sizes
    .map(
      (s) =>
        `<tr><th scope="row">${s.id}</th><td><b>${formatMinor(s.priceMinor)}</b></td><td>${num(s.attendees)}</td><td>${num(s.scanners)}</td><td>${num(s.staff)}</td><td>${num(s.emails)}</td><td>${s.extraPer100Minor === null ? 'Quoted' : `${formatMinor(s.extraPer100Minor)} per 100`}</td></tr>`,
    )
    .join('');
  return `<div class="tbl-wrap"><table class="tbl"><caption class="sr-only">Event pass sizes</caption><thead><tr><th scope="col">Size</th><th scope="col">Price</th><th scope="col">Attendees</th><th scope="col">Scanners</th><th scope="col">Door staff</th><th scope="col">Emails</th><th scope="col">Extra attendees</th></tr></thead><tbody>${rows}</tbody></table></div>`;
};
