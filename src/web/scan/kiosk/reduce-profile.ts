import { ReceiptLocatorSchema } from '../../../shared/contracts/profile-receipt.ts';
import type { KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { holdOf, type Step, toHome } from './reduce.ts';
import { KIOSK_TIMING } from './timing.ts';
import type { KioskEvent, KioskInput, KioskScreen, KioskState } from './types.ts';

export function hasReceiptOffer(view: KioskView): view is KioskView & { receiptLocator: string } {
  return (
    view.screen === 'welcome' &&
    view.card?.band === 'in' &&
    view.receiptOffer === true &&
    ReceiptLocatorSchema.safeParse(view.receiptLocator).success &&
    !view.handoff
  );
}

export function reduceProfile(state: KioskState, event: KioskEvent): Step | undefined {
  const sc = state.screen;
  const keep = { state, effects: [] };
  const changed =
    event.type === 'config' &&
    (event.config.configEpoch !== state.config?.configEpoch ||
      event.config.mode !== state.config.mode ||
      event.config.readerEpoch !== state.config.readerEpoch ||
      event.config.nfcReader.use !== state.config.nfcReader.use);
  if (event.type === 'receiptOffer') {
    if (
      sc.s !== 'view' ||
      event.epoch !== state.epoch ||
      state.config?.mode !== 'test' ||
      !state.net.online ||
      state.halt ||
      sc.via !== 'pass' ||
      !hasReceiptOffer(sc.view)
    )
      return keep;
    if (event.now >= sc.since + (holdOf(sc.view) ?? 0)) return toHome(state, event.now);
    const until = sc.since + KIOSK_TIMING.RECEIPT_HOLD;
    return {
      state: {
        ...state,
        screen: { s: 'profile', step: 'receipt', locator: sc.view.receiptLocator, until },
        epoch: state.epoch + 1,
      },
      effects: [],
    };
  }
  if (
    ((sc.s === 'view' && hasReceiptOffer(sc.view)) ||
      ((sc.s === 'view' || sc.s === 'help') && sc.protectedReferral)) &&
    ((event.type === 'net' && !event.online) || changed)
  ) {
    const reset = toHome(state, event.now);
    return {
      state: {
        ...reset.state,
        ...(event.type === 'net'
          ? { net: { online: false, since: event.now } }
          : { config: event.config }),
      },
      effects: reset.effects,
    };
  }
  if (sc.s !== 'profile')
    return event.type === 'profileReview' || event.type === 'profileFinish' ? keep : undefined;
  if (event.type === 'config') {
    if (!changed) return undefined;
    return toHome({ ...state, config: event.config }, event.now);
  }
  if (event.type === 'net' && !event.online)
    return toHome({ ...state, net: { online: false, since: event.now } }, event.now);
  if (event.type === 'net' || event.type === 'halt' || event.type === 'roster') return undefined;
  // A new pass ends the account QR and uses the ordinary fresh-visit path.
  if (sc.step === 'receipt' && event.type === 'scan') return undefined;
  if (event.type === 'done' || event.now >= sc.until) return toHome(state, event.now);
  if (event.type === 'touch' && sc.step === 'review')
    return { state: { ...state, idle: { lastInputAt: event.now, warning: false } }, effects: [] };
  if (event.type === 'profileReview' && event.epoch === state.epoch && sc.step === 'checking') {
    if (event.request.expiresAt <= event.now)
      return {
        state: toHome(state, event.now).state,
        effects: [{ t: 'profileCancel', attemptId: event.request.attemptId }],
      };
    return {
      state: {
        ...state,
        screen: {
          s: 'profile',
          step: 'review',
          request: event.request,
          until: event.request.expiresAt,
        },
        idle: { lastInputAt: event.now, warning: false },
      },
      effects: [],
    };
  }
  if (event.type === 'profileFinish' && event.epoch === state.epoch) {
    if (event.result === 'cancel') return toHome(state, event.now);
    // A public button cannot turn a customer answer into an admission or a badge override.
    const { state: home } = toHome(state, event.now);
    return {
      state: {
        ...home,
        screen: {
          s: 'view',
          view: { screen: 'see_desk' },
          protectedReferral: true,
          since: event.now,
          picked: [],
          via: 'pass',
        },
        lastRefusal: null,
        lastRefusalId: null,
      },
      effects: [],
    };
  }
  if (sc.step === 'checking' && event.type === 'view' && event.source === 'pass') return undefined;
  return keep;
}

// Carry only the eligible refusal across help and the manager's sign-in, never onto a public screen.
export function privateReferral(
  held: string | undefined,
  before: KioskState,
  event: KioskInput,
  next: KioskScreen,
): string | undefined {
  if ((next.s === 'view' || next.s === 'help') && next.protectedReferral) {
    if (
      event.type === 'profileFinish' &&
      before.screen.s === 'profile' &&
      event.epoch === before.epoch &&
      event.result === 'desk'
    ) {
      if (before.screen.step === 'review') return before.screen.request.attemptId;
      if (before.screen.step === 'checking') return event.attemptId;
    }
    return held;
  }
  if ((next.s === 'staff' && next.privateReview) || next.s === 'manager') return held;
  return undefined;
}
