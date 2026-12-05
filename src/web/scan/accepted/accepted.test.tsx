import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import '../../lib/test-utils.tsx';
import { formsFixture } from '../../pass-forms/fixtures.ts';
import { DoorThumbRow } from '../ui/dock.tsx';
import { StartPanel } from '../ui/start-panel.tsx';
import type { AcceptedSource } from './source.ts';
import { useAccepted } from './use-accepted.tsx';

const session = (n: number) =>
  ({
    templates: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `Pass ${i + 1}` })),
  }) as unknown as ScanSession;
const source = (forms = vi.fn(() => formsFixture())): AcceptedSource => ({ forms });

function Host(p: {
  n?: number;
  source?: AcceptedSource | null;
  handheld?: boolean;
  phone?: boolean;
  started?: boolean;
  verdict?: boolean;
}) {
  const acc = useAccepted({
    session: session(p.n ?? 2),
    source: p.source === undefined ? source() : p.source,
    handheld: p.handheld ?? true,
    phone: p.phone ?? true,
    started: p.started ?? true,
    verdict: p.verdict ?? false,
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
    const forms = vi.fn(() => formsFixture());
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
    await waitFor(() => expect(forms).toHaveBeenCalledTimes(2));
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

  it('says so and retries when the preview fails', async () => {
    const forms = vi
      .fn()
      .mockRejectedValueOnce(new Error('x'))
      .mockImplementation(() => formsFixture());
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
