import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
