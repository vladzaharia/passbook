import { type Step, toHome } from './reduce.ts';
import type { KioskEvent, KioskState } from './types.ts';

export function reduceManager(state: KioskState, event: KioskEvent): Step | undefined {
  const screen = state.screen;
  const keep = { state, effects: [] };
  if (screen.s !== 'manager' && !(screen.s === 'staff' && screen.privateReview))
    return event.type.startsWith('manager') ? keep : undefined;
  if (event.type === 'net' && !event.online)
    return toHome({ ...state, net: { online: false, since: event.now } }, event.now);
  if (event.type === 'halt' && event.halt) return toHome({ ...state, halt: event.halt }, event.now);
  if (
    event.type === 'config' &&
    (state.config?.configEpoch !== event.config.configEpoch ||
      state.config.readerEpoch !== event.config.readerEpoch ||
      !event.config.nfcReader.use ||
      event.config.mode !== 'test')
  )
    return toHome({ ...state, config: event.config }, event.now);
  if (
    event.type === 'net' ||
    event.type === 'halt' ||
    event.type === 'config' ||
    event.type === 'roster'
  )
    return undefined;
  if (event.type === 'done') return toHome(state, event.now);
  if (screen.s === 'staff') {
    if (event.type === 'staffPin' && (!screen.challenge || screen.challenge.expiresAt <= event.now))
      return keep;
    if (event.type === 'staffIn' && event.epoch === state.epoch) {
      if (
        !screen.busy ||
        !screen.challenge ||
        screen.challenge.expiresAt <= event.now ||
        event.who.role !== 'manager' ||
        !event.proofUntil ||
        event.proofUntil <= event.now
      )
        return { state: toHome(state, event.now).state, effects: [{ t: 'staffSignOut' }] };
      return {
        state: {
          ...state,
          screen: {
            s: 'manager',
            step: 'starting',
            until: Math.min(event.proofUntil, event.now + 60000),
          },
        },
        effects: [{ t: 'managerStart', epoch: state.epoch }],
      };
    }
    return event.type === 'staffPin' ||
      event.type === 'staffChallenge' ||
      event.type === 'staffFail' ||
      event.type === 'staffIn' ||
      event.type === 'scan' ||
      event.type === 'touch'
      ? undefined
      : keep;
  }
  if (event.now >= screen.until) return toHome(state, event.now);
  if (event.type === 'staffIn') return toHome(state, event.now);
  if (event.type === 'touch')
    return { state: { ...state, idle: { lastInputAt: event.now, warning: false } }, effects: [] };
  if (!('epoch' in event) || event.epoch !== state.epoch) return keep;
  if (event.type === 'managerDone' && screen.step === 'saving') {
    const home = toHome(state, event.now).state;
    const result =
      event.result === 'welcome'
        ? { screen: 'welcome' as const, card: { band: 'in' as const } }
        : { screen: 'see_desk' as const };
    return {
      state: event.result
        ? {
            ...home,
            screen: { s: 'view', view: result, via: 'pass', picked: [], since: event.now },
          }
        : home,
      effects: [{ t: 'staffSignOut' }],
    };
  }
  if (event.type === 'managerState') {
    if (
      !['starting', 'arming', 'opening', 'checking', 'cardArming'].includes(screen.step) ||
      event.screen.until > screen.until ||
      event.screen.until <= event.now
    )
      return toHome(state, event.now);
    return { state: { ...state, screen: event.screen }, effects: [] };
  }
  if (event.type === 'managerReady' && screen.step === 'handoff')
    return {
      state: {
        ...state,
        screen: {
          s: 'manager',
          step: 'arming',
          challengeId: screen.challenge.challengeId,
          idempotencyKey: '',
          until: screen.until,
        },
      },
      effects: [{ t: 'managerArm', epoch: state.epoch, challengeId: screen.challenge.challengeId }],
    };
  if (event.type === 'managerTap' && (screen.step === 'tap' || screen.step === 'cardTap')) {
    const { tag } = event;
    if (
      !tag.uid ||
      (!tag.ndef && tag.record) ||
      tag.uidRandom ||
      tag.source === 'keyboard' ||
      tag.incomplete
    )
      return toHome(state, event.now);
    return {
      state: {
        ...state,
        screen:
          'current' in screen ? { ...screen, step: 'checking' } : { ...screen, step: 'opening' },
      },
      effects: [
        {
          t: 'managerTap',
          epoch: state.epoch,
          tag,
          ...(screen.step === 'cardTap' ? { current: screen.current } : {}),
        },
      ],
    };
  }
  if (
    event.type === 'managerAction' &&
    screen.step === 'choices' &&
    screen.current.choices.includes(event.action)
  ) {
    if (event.action === 'card')
      return {
        state: { ...state, screen: { ...screen, step: 'cardArming' } },
        effects: [{ t: 'managerCardArm', epoch: state.epoch, current: screen.current }],
      };
    return {
      state: { ...state, screen: { ...screen, step: 'saving' } },
      effects: [
        { t: 'managerAction', epoch: state.epoch, current: screen.current, action: event.action },
      ],
    };
  }
  if (event.type === 'managerSave' && screen.step === 'form')
    return {
      state: {
        ...state,
        screen: { s: 'manager', step: 'saving', until: screen.until, current: screen.current },
      },
      effects: [{ t: 'managerSave', epoch: state.epoch, screen, values: event.values }],
    };
  if (event.type === 'managerOutcome' && screen.step === 'display')
    return {
      state: {
        ...state,
        screen: { s: 'manager', step: 'saving', until: screen.until, current: screen.current },
      },
      effects: [{ t: 'managerOutcome', epoch: state.epoch, screen, outcome: event.outcome }],
    };
  return keep;
}
