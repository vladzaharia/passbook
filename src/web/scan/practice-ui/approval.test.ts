import { describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanState } from '../machine/types.ts';
import {
  type ApprovalCtx,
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
const casey = (o: Partial<ApprovalCtx> = {}): ApprovalCtx => ({
  own: true,
  code: 'practice-p6',
  isCasey: (c) => c === 'practice-p6',
  ...o,
});

describe('approval practice answers', () => {
  it('an approved check-in after a sent PIN is let_in and exits approved, decision', () => {
    expect(approvedBetween(sent, approved)).toBe(true);
    expect(approvalAnswerBetween(sent, approved)).toBe('let_in');
    expect(approvalExits(sent, approved, casey())).toEqual(['approved', 'decision']);
  });
  it('another manager approving Casey is not the trainee: no answer, no exit', () => {
    expect(approvalAnswerBetween(sent, approved, false)).toBeNull();
    expect(approvalExits(sent, approved, casey({ own: false }))).toEqual([]);
  });
  it('an approval of someone other than Casey ticks approved but is no decision', () => {
    expect(approvalExits(sent, approved, casey({ code: 'practice-p2' }))).toEqual(['approved']);
  });
  it('a decision counts only Casey: a plain check-in of another code is not one', () => {
    const next = st({ loop: { s: 'ready' }, recent: [{ outcome: { kind: 'ok' } }] });
    expect(approvalExits(ready, next, casey())).toEqual(['decision']);
    expect(approvalExits(ready, next, casey({ code: 'practice-p1' }))).toEqual([]);
  });
  it('a refused PIN answers nothing', () => {
    expect(approvalAnswerBetween(sent, refused)).toBeNull();
    expect(approvalExits(sent, refused, casey())).toEqual([]);
  });
  it('clearing the held verdict unchecked is not_let_in', () => {
    expect(approvalAnswerBetween(held, ready)).toBe('not_let_in');
    expect(approvalExits(held, ready, casey())).toEqual(['decision']);
    expect(approvalExits(held, ready, casey({ code: 'practice-p1' }))).toEqual([]);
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
