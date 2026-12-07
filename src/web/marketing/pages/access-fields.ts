import { LADDER } from '@/shared/catalog/types.ts';
import { ACCESS_COPY } from '@/shared/copy/access.ts';
import { PLAN_OF_SLUG, type PricingCatalog } from './pricing-model.ts';

/** The visitor's zone, from the browser; the Worker falls back when it is absent or not a zone. */
export function setTimeZone(input: HTMLInputElement): void {
  try {
    input.value = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    input.value = '';
  }
}

/** The plan a `/access?plan=<slug>` link names; anything else is "Not sure". */
export const planFromSearch = (search: string): string =>
  PLAN_OF_SLUG[new URLSearchParams(search).get('plan') ?? ''] ?? 'unsure';

/** Plan options from the public catalog, in ladder order, then "Not sure". Left as "Not sure" if it does not load. */
export async function fillPlans(select: HTMLSelectElement): Promise<void> {
  let pub: PricingCatalog;
  try {
    const res = await fetch('/api/v1/catalog');
    if (!res.ok) return;
    pub = (await res.json()) as PricingCatalog;
  } catch {
    return;
  }
  const plans = Array.isArray(pub?.plans) ? pub.plans : [];
  const options = LADDER.flatMap((id) => {
    const plan = plans.find((p) => p.id === id);
    if (!plan) return [];
    const o = document.createElement('option');
    o.value = id;
    o.textContent = plan.name;
    return [o];
  });
  const unsure = document.createElement('option');
  unsure.value = 'unsure';
  unsure.textContent = ACCESS_COPY.planUnsure;
  select.replaceChildren(...options, unsure);
  const wanted = planFromSearch(window.location.search);
  select.value = options.some((o) => o.value === wanted) ? wanted : 'unsure';
}
