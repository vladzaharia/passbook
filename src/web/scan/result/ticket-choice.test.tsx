import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { inputBody, wireOf } from '../machine/commands-wire.ts';
import {
  FIXTURE_NOW,
  fixtureInput,
  fixtureOutcome,
  fixtureState,
} from '../machine/fixtures.test-support.ts';
import { viewOf } from '../machine/present.ts';
import { reduce } from '../machine/reduce.ts';
import { TicketChoice } from './ticket-choice.tsx';

const tickets = [
  { seat: 'A1', actionId: 'check_in', ticketProof: 'first' },
  { seat: 'B2', actionId: 'check_in', ticketProof: 'second' },
];
const env = { now: FIXTURE_NOW, id: () => 'new-key' };

it('sends only the chosen seat with the original tap and a fresh confirmation', () => {
  const tag = { uid: '04a10000000001', tech: 'a', source: 'native' } as const;
  const { code: _code, ...input } = fixtureInput({ tag, method: 'nfc' });
  const waiting = reduce(fixtureState({ posture: 'desk' }), { type: 'read', input }, env);
  const result = reduce(
    waiting.state,
    {
      type: 'answer',
      key: input.id,
      outcome: fixtureOutcome('refused', 'ambiguous', { tickets, card: null, display: null }),
    },
    env,
  );
  expect(result.state.loop.s).toBe('verdict');
  expect(result.state.recent).toEqual([]);
  expect(viewOf(result.state)).toMatchObject({
    tint: 'none',
    tone: null,
    hold: null,
    buddy: { mood: 'neutral' },
  });
  expect(result.cmds.some((c) => c.c === 'sound')).toBe(false);
  const later = { ...env, now: env.now + 6000 };
  expect(reduce(result.state, { type: 'tick' }, later).state.loop.s).toBe('verdict');
  expect(reduce(result.state, { type: 'dismiss' }, env).state.loop.s).toBe('ready');
  const next = fixtureInput({ sig: 'c:next', code: 'next', id: 'next' });
  expect(reduce(result.state, { type: 'read', input: next }, env).state.loop).toMatchObject({
    s: 'checking',
    input: next,
  });
  expect(result.cmds.some((c) => c.c === 'act')).toBe(false);
  const dispatch = vi.fn();
  render(<TicketChoice tickets={tickets} dispatch={dispatch} online />);
  fireEvent.click(screen.getByRole('button', { name: 'Check in seat B2' }));
  const event = dispatch.mock.calls[0]?.[0];
  expect(event).toEqual({ type: 'ticket.confirm', ticketProof: 'second' });
  const chosen = reduce(result.state, event, env);
  const action = chosen.cmds.find((c) => c.c === 'act');
  expect(action).toMatchObject({
    key: 'new-key',
    draft: { actionId: 'check_in', confirmed: true },
  });
  if (action?.c !== 'act') throw new Error('Expected a check-in.');
  expect(inputBody(wireOf(action.input))).toEqual({ tag, method: 'nfc', ticketProof: 'second' });
  expect(reduce(chosen.state, event, env).cmds).toEqual([]);
  expect(reduce(result.state, { ...event, ticketProof: 'stale' }, env).cmds).toEqual([]);
});

it('disables confirmation offline and keeps a resolved pass pin alongside its NFC read', () => {
  const dispatch = vi.fn();
  render(<TicketChoice tickets={tickets} dispatch={dispatch} online={false} />);
  expect(screen.getByRole('button', { name: 'Check in seat B2' })).toBeDisabled();
  const tag = { uid: '04a10000000001', tech: 'a', source: 'native' } as const;
  const pinned = { tag, method: 'nfc', passId: 'resolved-pass' } as const;
  expect(inputBody(wireOf(pinned))).toEqual(pinned);
});
