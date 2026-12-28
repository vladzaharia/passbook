import { expect, it, vi } from 'vitest';
import { flush } from '../machine/store.test-support.ts';
import { setup, start, tag } from './visit-test-fixtures.ts';

it.each(['cancel', 'different', 'continue', 'expired', 'replay'])(
  'requires a matching fresh reservation after approval (%s)',
  async (outcome) => {
    const { api, claims, clock, visit, store } = setup();
    const end = vi.fn();
    api.profilePreflight
      .mockResolvedValueOnce({ step: 'retap' })
      .mockResolvedValueOnce({ step: 'desk', attemptId: 'attempt' });
    expect(visit.start(start, end)).toBe(true);
    await flush();
    visit.respond('retap');
    await flush();
    claims.route({ method: 'nfc', tag });
    await flush();
    const approval = visit.approval();
    const opened = approval?.start();
    if (!approval || opened?.kind !== 'profile') throw new Error('Expected a held review');
    expect(
      approval.approved({
        overrideId: 'one',
        actionId: 'check_in',
        expiresAt: clock.now() + 15000,
      }),
    ).toBe(true);
    expect(approval.details()).toBeNull();
    const ready = vi.fn();
    api.reservePresentation.mockResolvedValueOnce({
      state: 'reserved',
      presentation: outcome === 'replay' ? 'opaque' : 'fresh',
      expiresAt: clock.now() + (outcome === 'expired' ? 0 : 13000),
    });
    const confirmation = approval.confirmCard(ready);
    expect(await approval.confirmCard(ready)).toBe(false);
    await flush();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(api.presentationIntent.mock.calls[1]?.[0]).toEqual({
      actionId: 'check_in',
      idempotencyKey: opened.request.idempotencyKey,
    });
    expect(claims.route({ method: 'camera', code: 'wrong', format: 'qr' })).toBe(true);
    expect(approval.details()).toBeNull();
    claims.route({
      method: 'nfc',
      tag: outcome === 'different' ? { ...tag, uid: '04AABBCCDDEE09' } : tag,
    });
    const valid = outcome === 'cancel' || outcome === 'continue';
    expect(await confirmation).toBe(valid);
    expect(api.reservePresentation).toHaveBeenCalledTimes(outcome === 'different' ? 1 : 2);
    expect(api.presentationStatus).not.toHaveBeenCalled();
    if (valid) {
      expect(approval.details()).toMatchObject({
        approval: { overrideId: 'one' },
        preflight: { actionId: 'check_in', idempotencyKey: 'key' },
      });
      if (outcome === 'cancel') visit.cancel();
      else approval.complete({ step: 'continue', continuation: 'skip' });
    }
    if (outcome === 'continue') {
      expect(api.cancelPresentation).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalledExactlyOnceWith({
        actionId: 'check_in',
        presentation: 'opaque',
        continuation: 'skip',
      });
    } else {
      expect(end).toHaveBeenCalledExactlyOnceWith(null);
      expect(api.cancelPresentation).toHaveBeenCalledWith('opaque');
      if (outcome === 'cancel') expect(api.cancelPresentation).toHaveBeenCalledWith('fresh');
    }
    expect(claims.held()).toBe(false);
    if (outcome === 'expired' || outcome === 'replay') {
      expect(claims.route({ method: 'nfc', tag })).toBe(true);
    }
    expect(claims.route({ method: 'nfc', tag: { ...tag, uid: '04AABBCCDDEE11' } })).toBe(false);
    store.dispose();
  },
);
