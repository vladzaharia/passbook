import { describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanState } from '../machine/types.ts';
import {
  approvalAnswerBetween,
  approvalExits,
  approvalHeld,
  approvedBetween,
  canApprove,
} from './approval.ts';

const st = (o: Record<string, unknown>) =>
  ({
    started: true,
    loop: { s: 'ready' },
    recent: [],
    overlay: null,
    ...o,
  }) as unknown as ScanState;
const held = st({ loop: { s: 'verdict', outcome: { kind: 'blocked', reason: 'needs_approval' } } });
const sent = st({ loop: { s: 'applying', retry: { pin: true } } });
const approved = st({ loop: { s: 'verdict', outcome: { kind: 'ok' } } });
const refused = st({
  loop: { s: 'verdict', outcome: { kind: 'blocked', reason: 'needs_approval' } },
});
const ready = st({});

describe('approval practice answers', () => {
  it('an approved check-in after a sent PIN is let_in and exits approved, decision', () => {
    expect(approvedBetween(sent, approved)).toBe(true);
    expect(approvalAnswerBetween(sent, approved)).toBe('let_in');
    expect(approvalExits(sent, approved)).toEqual(['approved', 'decision']);
  });
  it('a refused PIN answers nothing', () => {
    expect(approvalAnswerBetween(sent, refused)).toBeNull();
    expect(approvalExits(sent, refused)).toEqual([]);
  });
  it('clearing the held verdict unchecked is not_let_in', () => {
    expect(approvalAnswerBetween(held, ready)).toBe('not_let_in');
    expect(approvalExits(held, ready)).toEqual(['decision']);
  });
  it('a PIN going out is not an answer', () => {
    expect(approvalAnswerBetween(held, sent)).toBeNull();
  });
  it('a held verdict or a PIN in flight holds the coach', () => {
    expect(approvalHeld(held)).toBe(true);
    expect(approvalHeld(sent)).toBe(true);
    expect(approvalHeld(ready)).toBe(false);
  });
});

describe('canApprove', () => {
  const session = (role: string, approvals = 'manager') =>
    ({ staff: { role }, scanner: { settings: { approvals } } }) as unknown as ScanSession;
  it('offers managers, and desk only where Desk approves', () => {
    expect(canApprove(session('manager'))).toBe(true);
    expect(canApprove(session('desk', 'desk'))).toBe(true);
    expect(canApprove(session('desk'))).toBe(false);
    expect(canApprove(session('door'))).toBe(false);
  });
});
