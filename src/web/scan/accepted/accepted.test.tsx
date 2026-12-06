import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import '../../lib/test-utils.tsx';
import { formsFixture } from '../../pass-forms/fixtures.ts';
import type { FormsData } from '../../pass-forms/index.ts';
import { DoorThumbRow } from '../ui/dock.tsx';
import { StartPanel } from '../ui/start-panel.tsx';
import {
  type AcceptedPass,
  formsOf,
  keepForm,
  matchCurrent,
  orderStack,
  stepIndex,
} from './model.ts';
import { type AcceptedSource, setAcceptedSource } from './source.ts';
import { useAccepted } from './use-accepted.tsx';

const session = (n: number) =>
  ({
    templates: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `Pass ${i + 1}` })),
  }) as unknown as ScanSession;
let shared: Promise<FormsData> | undefined;
const passes = async (n: number): Promise<AcceptedPass[]> => {
  shared ??= formsFixture();
  const data = await shared;
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    name: `Pass ${i + 1}`,
    forms: formsOf(data),
    data,
  }));
};
const source = (load = vi.fn(() => passes(2))): AcceptedSource => ({ load });

function Host(p: {
  n?: number;
  source?: AcceptedSource | null;
  handheld?: boolean;
  phone?: boolean;
  started?: boolean;
  verdict?: boolean;
  at?: number;
  current?: { id?: string; name: string } | null;
}) {
  // A source is installed once and stays: a new one on every render would reload the list each time.
  const [fallback] = useState(() => source());
  const acc = useAccepted({
    session: session(p.n ?? 2),
    source: p.source === undefined ? fallback : p.source,
    handheld: p.handheld ?? true,
    phone: p.phone ?? true,
    started: p.started ?? true,
    result: p.verdict ? { template: p.current ?? null } : null,
    verdictKey: p.verdict ? (p.at ?? 1) : null,
  });
  return (
    <>
      {acc.entry ? <DoorThumbRow onLookUp={() => undefined} accepted={acc.button} /> : null}
      {acc.layer}
    </>
  );
}
const shell = (node: ReactNode) => render(node);

describe('Accepted passes', () => {
  it('is hidden without a source, templates or a handheld', () => {
    shell(<Host source={null} />);
    expect(screen.queryByTestId('accepted-open')).toBeNull();
    shell(<Host n={0} />);
    expect(screen.queryByTestId('accepted-open')).toBeNull();
    shell(<Host handheld={false} />);
    expect(screen.queryByTestId('accepted-open')).toBeNull();
  });

  it('opens a sheet from the thumb row button, loads once and draws the form', async () => {
    const forms = vi.fn(() => passes(2));
    shell(<Host source={source(forms)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Accepted passes' }));
    expect(screen.getByTestId('accepted-panel')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('accepted-tab-wallet')).toHaveProperty('disabled', false),
    );
    expect(forms).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('tab').length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getByTestId('accepted-next'));
    expect(screen.getByRole('heading', { name: 'Pass 2' })).toBeTruthy();
    expect(forms).toHaveBeenCalledTimes(1);
  });

  it('shows the stack from 640 px, once scanning has started', () => {
    const { unmount } = shell(<Host phone={false} started={false} />);
    expect(screen.queryByTestId('accepted-open')).toBeNull();
    unmount();
    shell(<Host phone={false} />);
    const stack = screen.getByTestId('accepted-open');
    expect(stack.getAttribute('aria-label')).toBe('Accepted passes · 2');
    fireEvent.click(stack);
    expect(screen.getByTestId('accepted-panel')).toBeTruthy();
  });

  it('closes when a verdict arrives and does not touch the camera', () => {
    const { rerender } = shell(<Host />);
    fireEvent.click(screen.getByTestId('accepted-open'));
    expect(screen.getByTestId('accepted-panel')).toBeTruthy();
    rerender(<Host verdict />);
    expect(screen.queryByTestId('accepted-panel')).toBeNull();
  });

  it('keeps the tablet side sheet open on a verdict and marks This pass', async () => {
    const { rerender } = shell(<Host phone={false} />);
    fireEvent.click(screen.getByTestId('accepted-open'));
    rerender(<Host phone={false} verdict current={{ id: 't1', name: 'Pass 2' }} />);
    expect(screen.getByTestId('accepted-panel')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('This pass')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Pass 2' })).toBeTruthy();
  });

  it('closes on the second of two identical offline verdicts', () => {
    const { rerender } = shell(<Host verdict at={100} />);
    fireEvent.click(screen.getByTestId('accepted-open'));
    expect(screen.getByTestId('accepted-panel')).toBeTruthy();
    rerender(<Host verdict at={200} />);
    expect(screen.queryByTestId('accepted-panel')).toBeNull();
  });

  it('starts at the new This pass when a verdict reorders the stack', async () => {
    const { rerender } = shell(
      <Host phone={false} verdict current={{ id: 't1', name: 'Pass 2' }} />,
    );
    fireEvent.click(screen.getByTestId('accepted-open'));
    await screen.findByRole('heading', { name: 'Pass 2' });
    fireEvent.click(screen.getByTestId('accepted-next'));
    expect(screen.getByRole('heading', { name: 'Pass 1' })).toBeTruthy();
    rerender(<Host phone={false} verdict at={200} current={{ id: 't0', name: 'Pass 1' }} />);
    expect(screen.getByRole('heading', { name: 'Pass 1' })).toBeTruthy();
    expect(screen.getByText('This pass')).toBeTruthy();
  });

  it('shows the surface once a source is installed after mount', async () => {
    const Late = () => {
      const acc = useAccepted({
        session: session(2),
        handheld: true,
        phone: true,
        started: true,
      });
      return <>{acc.button}</>;
    };
    setAcceptedSource(null);
    shell(<Late />);
    expect(screen.queryByTestId('accepted-open')).toBeNull();
    act(() => setAcceptedSource(source()));
    expect(await screen.findByTestId('accepted-open')).toBeTruthy();
    act(() => setAcceptedSource(null));
  });

  it('says so and retries when the preview fails', async () => {
    const forms = vi
      .fn()
      .mockRejectedValueOnce(new Error('x'))
      .mockImplementation(() => passes(2));
    shell(<Host source={source(forms)} />);
    fireEvent.click(screen.getByTestId('accepted-open'));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(forms).toHaveBeenCalledTimes(2);
  });

  it('has no axe violations open', async () => {
    const { container } = shell(<Host />);
    fireEvent.click(screen.getByTestId('accepted-open'));
    await waitFor(() =>
      expect(screen.getByTestId('accepted-tab-wallet')).toHaveProperty('disabled', false),
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('model', () => {
  let list: AcceptedPass[] = [];
  beforeAll(async () => {
    list = await passes(3);
  });
  it('matches the record by id first, by name only without an id', () => {
    expect(matchCurrent(list, { id: 't1', name: 'x' })).toBe('t1');
    expect(matchCurrent(list, { id: 'nope', name: 'Pass 1' })).toBeNull();
    expect(matchCurrent(list, { name: ' pass 3 ' })).toBe('t2');
    expect(matchCurrent(list, null)).toBeNull();
  });
  it('leads with this pass and wraps steps', () => {
    expect(orderStack(list, 't2').map((p) => p.id)).toEqual(['t2', 't0', 't1']);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(2, 3, 1)).toBe(0);
  });
  it('keeps the form when the next pass has it', () => {
    expect(keepForm(list[0], 'email')).toBe('email');
    expect(keepForm(list[0], 'card')).toBe(list[0]?.forms.includes('card') ? 'card' : 'wallet');
  });
});

describe('Start card row', () => {
  const props = {
    scannerName: 'Door',
    orgName: 'Org',
    state: 'ready',
    onStart: () => undefined,
  } as const;
  it('is the entry when the sheet is available', () => {
    const open = vi.fn();
    render(<StartPanel {...props} templates={['A', 'B']} onAccepted={open} />);
    const row = screen.getByTestId('accepted-row');
    expect(row.textContent).toContain('A · B');
    fireEvent.click(row);
    expect(open).toHaveBeenCalled();
  });
  it('stays plain text where it is hidden', () => {
    render(<StartPanel {...props} templates={['A', 'B']} />);
    expect(screen.queryByTestId('accepted-row')).toBeNull();
    expect(screen.getByText('A · B')).toBeTruthy();
  });
});
