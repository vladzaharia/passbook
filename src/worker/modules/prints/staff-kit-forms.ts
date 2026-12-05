import { PAPER_SIZES, type PaperSize, stockOf } from '../../../passkit/template/paper-sizes.ts';
import { effectiveChannels } from '../../../shared/channels.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { loadTemplate } from '../channels/service.ts';
import { formTemplates } from './repo-staff-kit-signals.ts';

/** The forms "We accept" can name; Email is drawn apart, as the form with no code. */
export type KitForm = 'wallet' | 'page' | 'card' | 'paper';
export const KIT_FORMS: readonly KitForm[] = ['wallet', 'page', 'card', 'paper'];

export interface AcceptedForms {
  forms: KitForm[];
  /** An accepted template prints, with its paper channel on. */
  printDesign: boolean;
  /** One of those prints is a pickup ticket. */
  pickup: boolean;
}

const stock = (size: string | null): 'card' | 'paper' =>
  size && (PAPER_SIZES as readonly string[]).includes(size) ? stockOf(size as PaperSize) : 'paper';

/**
 * The forms the accepted templates come in, after the platform, plan, org and template channel policy
 * (`null`: every active template of the org). With no template to read, every form is named.
 */
export async function acceptedForms(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  templateIds: readonly string[] | null,
): Promise<AcceptedForms> {
  const rows = await formTemplates(ctx.env.DB, orgId, templateIds);
  if (rows.length === 0) return { forms: [...KIT_FORMS], printDesign: false, pickup: false };
  const on = new Set<KitForm>();
  let printDesign = false;
  let pickup = false;
  const loaded = await Promise.all(
    rows.map(async (r) => ({
      r,
      ch: effectiveChannels(
        (await loadTemplate(ctx, { id: r.id, orgId, activeVersion: r.active_version }, mode))
          .inputs,
      ),
    })),
  );
  for (const { r, ch } of loaded) {
    if (ch.apple.on || ch.google.on || ch.samsung.on) on.add('wallet');
    if (ch.mobile.on) on.add('page');
    if (ch.paper.on && r.has_paper === 1) {
      on.add(stock(r.paper_size));
      printDesign = true;
      if (r.paper_kind === 'pickup') pickup = true;
    }
  }
  return { forms: KIT_FORMS.filter((f) => on.has(f)), printDesign, pickup };
}
