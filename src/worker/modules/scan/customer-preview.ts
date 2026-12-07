import { okHeadline, renderCustomerView } from '../../../passkit/template/scan-display/customer.ts';
import { type ScanCustomerView, ScanCustomerViewSchema } from '../../../shared/contracts/scan-customer.ts';
import type { VerdictSettings } from '../../../shared/contracts/scan-customer-display.ts';
import type { CustomerDisplayPreviewRequest } from '../../../shared/contracts/scan-customer-preview.ts';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { getScanner } from './repo-device.ts';

type Sample = CustomerDisplayPreviewRequest['sample'];
type Slot = { word?: string; icon?: string | { mark: string }; sub?: VerdictSub };
type VerdictSub = { kind: 'none' | 'until' | 'greet' | 'lane' | 'stayed' } | { kind: 'text'; text: string };

function routeOf(verdict: VerdictSettings, sample: Sample): { route?: string; lane?: string } {
  if (sample.state === 'hold') return verdict.holdRoute ? { route: verdict.holdRoute } : {};
  if (sample.state === 'desk') return verdict.deskRoute ? { route: verdict.deskRoute } : {};
  if (sample.state === 'ready' || sample.state === 'review') return {};
  const rule = (verdict.routes ?? []).find(({ when }) => {
    const hits = [
      when.templates?.includes(sample.templateId ?? ''),
      when.variants?.some((v) => v.template === sample.templateId),
      when.zones?.includes(sample.zoneId ?? ''),
    ].filter((hit) => hit !== undefined);
    return hits.length > 0 && hits.some(Boolean);
  });
  return rule ? { route: rule.route, ...(rule.lane ? { lane: rule.lane } : {}) } : {};
}

function subOf(sub: VerdictSub | undefined, sample: Sample, lane?: string): string | null {
  if (sub?.kind === 'text') return sub.text;
  if (sub?.kind === 'until') return sample.until ?? null;
  if (sub?.kind === 'greet' && sample.firstName)
    return CUSTOMER_COPY.greet.replace('{name}', sample.firstName);
  if (sub?.kind === 'lane') return lane ?? null;
  return null;
}

/**
 * The customer view the settings give one made-up scan. Pure and device-free. Swap for the live
 * `resolveVerdict` once it lands, so the preview and the screen cannot drift.
 */
export function previewCustomerView(
  request: CustomerDisplayPreviewRequest,
  at: number,
  timeZone: string,
  test: boolean,
): { view: ScanCustomerView; marks: string[] } {
  const { settings, sample } = request;
  const verdict = settings.verdict ?? {};
  const { state } = sample;
  const slot: Slot | undefined =
    state === 'in' || state === 'out' || state === 'value' || state === 'hold' || state === 'desk'
      ? (verdict.slots?.[state] as Slot | undefined)
      : undefined;
  const { route, lane } = routeOf(verdict, sample);
  const sub = state === 'hold' || state === 'desk' ? null : subOf(slot?.sub, sample, lane);
  const common = { ref: 'preview', at, where: '', test, locale: 'en', timeZone, now: at };
  let base: ScanCustomerView;
  if (state === 'ready') {
    base = renderCustomerView(null, {}, { ...common, screen: 'ready' });
    if (sample.firstName) {
      const greet = CUSTOMER_COPY.greet.replace('{name}', sample.firstName);
      base = { ...base, greet, band: { headline: greet, sub: null } };
    }
  } else if (state === 'review') {
    base = renderCustomerView(null, {}, { ...common, screen: 'review', headline: CUSTOMER_COPY.toPay });
  } else if (state === 'hold' || state === 'desk') {
    base = renderCustomerView(null, {}, { ...common, screen: 'see_desk' });
    const headline = slot?.word ?? (state === 'hold' ? CUSTOMER_COPY.holdHeadline : CUSTOMER_COPY.calmDesk);
    base = { ...base, screen: state === 'hold' ? 'hold' : 'see_desk', band: { headline, sub: null } };
  } else {
    const headline = slot?.word ?? okHeadline({ direction: state === 'out' ? 'out' : 'in' });
    base = renderCustomerView(null, {}, { ...common, screen: 'ok', headline, sub });
  }
  const icon = slot?.icon;
  const showsFacts = state === 'in' || state === 'out' || state === 'value';
  const view = {
    ...base,
    ...(state === 'in' || state === 'out' ? { direction: state } : {}),
    ...(showsFacts && sample.partial ? { partial: true as const } : {}),
    ...(showsFacts && sample.until ? { until: sample.until } : {}),
    ...(typeof icon === 'string' ? { glyph: icon } : {}),
    ...(icon && typeof icon === 'object' ? { mark: icon.mark } : {}),
    ...(route ? { route } : {}),
    ...(lane ? { lane } : {}),
  };
  const parsed = ScanCustomerViewSchema.safeParse(view);
  if (!parsed.success)
    throw new ValidationError(
      'These settings do not fit this state.',
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      'CUSTOMER_PREVIEW_INVALID',
    );
  const masks = Object.values(verdict.slots ?? {}).flatMap((s) => {
    const mark = (s as Slot | undefined)?.icon;
    return mark && typeof mark === 'object' ? [mark.mark] : [];
  });
  return { view: parsed.data, marks: [...new Set(masks)].slice(0, 4) };
}

/** Admin only: the device is read inside the admin's own org and mode, and nothing is written. */
export async function previewDeviceCustomerDisplay(
  ctx: ServiceContext,
  actor: ScanActor,
  deviceId: string,
  request: CustomerDisplayPreviewRequest,
) {
  if (actor.principal !== 'admin')
    throw new ForbiddenError('Only a console admin can preview a screen.');
  const device = await getScanner(ctx.env.DB, deviceId);
  if (!device || device.orgId !== actor.orgId || device.mode !== actor.mode)
    throw new NotFoundError('Device not found.', 'SCANNER_NOT_FOUND');
  return previewCustomerView(request, ctx.clock.now(), device.timeZone, device.mode === 'test');
}
