import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { pausedLine, UI_COPY } from './copy.ts';
import { Stage, StageChecking } from './stage.tsx';

describe('Stage', () => {
  it('shows Checking until the art loads', () => {
    render(<Stage kind="paused" title="Paused" testId="s" />);
    expect(screen.getByTestId('scan-checking')).toBeInTheDocument();
  });
  it.each([
    ['paused', 'Paused'],
    ['ended', 'Ended'],
    ['closed', 'Closed'],
  ] as const)('%s has its title and no Try again', async (kind, title) => {
    render(<Stage kind={kind} title={title} />);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
  it('offline retries', async () => {
    const onRetry = vi.fn();
    render(
      <Stage kind="offline" title="Offline" line="Waiting for connection" onRetry={onRetry} />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
  it('checking is a status', () => {
    render(<StageChecking />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking');
  });
});

describe('Stage paused', () => {
  it.each([
    ['manager', 'Paused by Manager.'],
    ['desk', 'Paused by Desk.'],
    ['admin', 'Paused by Admin.'],
    [null, 'Paused by a manager.'],
    [undefined, 'Paused by a manager.'],
  ] as const)('names the pauser role %s', async (role, line) => {
    render(<Stage kind="paused" title="Paused" line={pausedLine(role)} />);
    expect(await screen.findByText(line)).toBeInTheDocument();
  });
  it('names the generic pauser, never the viewer: the session does not say who paused', async () => {
    render(<Stage kind="paused" title="Paused" line={UI_COPY.pausedBy} />);
    expect(await screen.findByText('Paused by a manager.')).toBeInTheDocument();
  });
});

describe('Stage ended', () => {
  it('shows the expired pass and its action', async () => {
    render(
      <Stage
        kind="ended"
        title="Session ended"
        action={<button type="button">Choose event</button>}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Choose event' })).toBeInTheDocument();
    expect(document.querySelector('.dim .c3')).not.toBeNull();
  });
});

describe('Stage tone', () => {
  it('paused is amber and closed is slate, each with its own state', async () => {
    const { rerender } = render(<Stage kind="paused" title="Paused" />);
    const paused = await screen.findByTestId('state-view');
    expect(paused).toHaveAttribute('data-state', 'paused');
    expect(paused).toHaveAttribute('data-tone', 'amber');
    rerender(<Stage kind="closed" title="Closed" />);
    const closed = await screen.findByText('Closed');
    expect(closed.closest('[data-testid="state-view"]')).toHaveAttribute('data-state', 'closed');
    expect(closed.closest('[data-testid="state-view"]')).toHaveAttribute('data-tone', 'slate');
  });
});
