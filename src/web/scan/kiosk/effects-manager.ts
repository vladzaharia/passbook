import { TagReadSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import {
  CardOnlyNoticeSchema,
  CardValuesSchema,
} from '../../../shared/contracts/scan-card-only.ts';
import {
  DeskCaseSchema,
  DeskChallengeResultSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import type { EffectEnv } from './effects.ts';
import type { KioskEffect } from './types.ts';

type ManagerEffect = Extract<KioskEffect, { t: `manager${string}` }>;

export async function runManagerEffect(fx: ManagerEffect, env: EffectEnv) {
  const { manager, dispatch } = env;
  if (!manager) return dispatch({ type: 'done' });
  if (fx.t === 'managerDiscard')
    return manager
      .cancelChallenge(fx.challengeId)
      .catch(() =>
        env.report('kiosk.manager_cancel_failed', new Error('Unable to close the review.')),
      );
  if (fx.t === 'managerCancel')
    return manager
      .cancel(fx.current)
      .catch(() =>
        env.report('kiosk.manager_cancel_failed', new Error('Unable to close the review.')),
      );
  const signal = env.signal();
  const screen = env.state().screen;
  if (screen.s !== 'manager' || env.state().epoch !== fx.epoch) return;
  const alive = () => !signal.aborted && env.state().epoch === fx.epoch;
  const finish = () => {
    if (alive()) dispatch({ type: 'managerDone', epoch: fx.epoch });
  };
  try {
    if (fx.t === 'managerStart') {
      const attemptId = env.takeReferral();
      if (!attemptId || screen.step !== 'starting') throw new Error('Private referral expired.');
      const challenge = DeskChallengeResultSchema.parse(await manager.challenge(attemptId, signal));
      if (!alive()) return await manager.cancelChallenge(challenge.challengeId);
      return dispatch({
        type: 'managerState',
        epoch: fx.epoch,
        screen: {
          s: 'manager',
          step: 'handoff',
          challenge,
          until: Math.min(screen.until, challenge.expiresAt),
        },
      });
    }
    if (fx.t === 'managerArm') {
      if (screen.step !== 'arming' || fx.challengeId !== screen.challengeId)
        throw new Error('Wrong handoff.');
      const idempotencyKey = env.newId();
      await manager.arm(fx.challengeId, idempotencyKey, signal);
      if (alive())
        dispatch({
          type: 'managerState',
          epoch: fx.epoch,
          screen: { ...screen, step: 'tap', idempotencyKey },
        });
      return;
    }
    if (fx.t === 'managerCardArm') {
      if (!manager.card || screen.step !== 'cardArming')
        throw new Error('Card service unavailable.');
      const idempotencyKey = env.newId();
      await manager.card.arm(fx.current, idempotencyKey, signal);
      if (alive())
        dispatch({
          type: 'managerState',
          epoch: fx.epoch,
          screen: { ...screen, step: 'cardTap', idempotencyKey },
        });
      return;
    }
    if (fx.t === 'managerAction') {
      await manager.resolve(fx.current, fx.action, signal);
      return finish();
    }
    if (fx.t === 'managerSave') {
      if (!manager.card) throw new Error('Card service unavailable.');
      await manager.card.save(fx.screen.current, fx.screen.notice, fx.values, signal);
      return finish();
    }
    if (fx.t === 'managerOutcome') {
      if (!manager.card) throw new Error('Card service unavailable.');
      await manager.card.outcome(fx.screen.current, fx.screen.receiptId, fx.outcome, signal);
      return finish();
    }
    const tag = TagReadSchema.parse(fx.tag);
    if (!tag.uid || tag.uidRandom || tag.incomplete || tag.source === 'keyboard')
      throw new Error('Unsupported presentation.');
    if (screen.step !== 'opening' && screen.step !== 'checking')
      throw new Error('Reader unavailable.');
    const { idempotencyKey } = screen;
    const reader = fx.current ? manager.card : manager;
    if (!reader) throw new Error('Card service unavailable.');
    const proof = await reader.reserve({ tag, idempotencyKey }, signal);
    if (!alive()) return;
    if (
      !proof.reference ||
      !proof.actionId ||
      proof.actionId === 'auto' ||
      proof.idempotencyKey !== idempotencyKey ||
      proof.expiresAt <= env.state().now
    )
      throw new Error('Stale presentation.');
    if (!fx.current) {
      if (screen.step !== 'opening') throw new Error('Private handoff expired.');
      const current = DeskCaseSchema.parse(await manager.open(proof, signal, screen.challengeId));
      if (!manager.card) current.choices = current.choices.filter((action) => action !== 'card');
      if (!alive()) return await manager.cancel(current);
      if (!current.choices.length || current.expiresAt <= env.state().now) {
        await manager.cancel(current);
        throw new Error('Unavailable review.');
      }
      return dispatch({
        type: 'managerState',
        epoch: fx.epoch,
        screen: {
          s: 'manager',
          step: 'choices',
          current,
          until: Math.min(screen.until, current.expiresAt),
        },
      });
    }
    const current = fx.current;
    if (!manager.card) throw new Error('Card service unavailable.');
    const notice = CardOnlyNoticeSchema.parse(await manager.card.preview(current, proof, signal));
    if (!alive()) return;
    if (notice.caseId !== current.caseId || notice.revision !== current.revision)
      throw new Error('Different case.');
    const until = Math.min(screen.until, notice.reviewUntil ?? notice.expiresAt, proof.expiresAt);
    if (!notice.existing)
      return dispatch({
        type: 'managerState',
        epoch: fx.epoch,
        screen: { s: 'manager', step: 'form', current, notice, until },
      });
    const display = await manager.card.view(current, notice, signal);
    if (!alive()) return;
    const values = CardValuesSchema.parse(display.values);
    if (
      Object.keys(values).length !== notice.outputs.length ||
      notice.outputs.some((output) => !values[output])
    )
      throw new Error('Incomplete details.');
    dispatch({
      type: 'managerState',
      epoch: fx.epoch,
      screen: {
        s: 'manager',
        step: 'display',
        current,
        values,
        receiptId: display.receiptId,
        until: Math.min(until, display.expiresAt),
      },
    });
  } catch {
    if (alive()) dispatch({ type: 'done' });
    else env.report('kiosk.manager_review_failed', new Error('Private review closed.'));
  }
}
