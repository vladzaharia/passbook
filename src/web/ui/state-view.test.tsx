import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { StateView } from './state-view.tsx';

const view = () => screen.getByTestId('state-view');

describe('StateView', () => {
  it('derives a tone from the state and lets a prop override it', () => {
    const { rerender } = render(<StateView state="paused" art="passes" title="Paused" />);
    expect(view()).toHaveAttribute('data-tone', 'amber');
    rerender(<StateView state="closed" art="passes" title="Closed" />);
    expect(view()).toHaveAttribute('data-tone', 'slate');
    rerender(<StateView state="paused" tone="slate" art="passes" title="Back soon" />);
    expect(view()).toHaveAttribute('data-tone', 'slate');
  });

  it.each([
    ['inline', false],
    ['panel', true],
    ['stage', true],
    ['hosted', true],
  ] as const)('%s: carries its size and seats a buddy only when not inline', (size, buddy) => {
    const { container } = render(<StateView size={size} art="passes" title="No passes yet" />);
    expect(view()).toHaveAttribute('data-size', size);
    expect(view()).toHaveAttribute('data-state', 'empty');
    expect(container.querySelector('[data-buddy]') !== null).toBe(buddy);
  });

  it('says a title, at most one line, one action and a link', () => {
    render(
      <StateView
        title="No passes yet"
        line="Create one."
        action={<button type="button">Create pass</button>}
        secondary={<a href="/docs">Read more</a>}
      />,
    );
    expect(view().querySelectorAll('p')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Create pass' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read more' })).toBeInTheDocument();
  });

  it('is slate for failed and forbidden, neutral otherwise', () => {
    const tone = (state: 'failed' | 'no-access' | 'empty' | 'not-found') => {
      const { unmount } = render(<StateView state={state} title="x" />);
      const value = view().dataset.tone;
      unmount();
      return value;
    };
    expect(tone('failed')).toBe('system');
    expect(tone('no-access')).toBe('slate');
    expect(tone('empty')).toBe('neutral');
    expect(tone('not-found')).toBe('neutral');
  });

  it.each(['panel', 'inline'] as const)('draws the slate ground for failed at size %s', (size) => {
    const { unmount } = render(<StateView state="failed" size={size} title="x" />);
    expect(view().className).toContain('bg-(--pk-slate-bg)');
    unmount();
    render(<StateView state="empty" size={size} title="x" />);
    expect(view().className).not.toContain('bg-(--pk-slate-bg)');
  });

  it('reads a failure out as an alert, with the sad buddy', () => {
    const { container } = render(<StateView state="failed" alert title="Passes did not load." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Passes did not load.');
    expect(container.querySelector('[data-buddy] [data-part="w"]')).toHaveAttribute(
      'data-mood',
      'sad',
    );
  });

  it('makes the title the page h1 when asked', () => {
    render(<StateView heading state="not-found" art="torn" title="Pass not found" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Pass not found' })).toBeInTheDocument();
  });

  it('shows loading as a status band with no art', () => {
    const { container } = render(<StateView state="loading" title="Checking…" />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking…');
    expect(container.querySelector('[data-buddy], svg')).toBeNull();
  });

  it('loads the art on demand when given a loader', async () => {
    render(
      <StateView
        title="Lazy"
        artLoader={async () => ({ default: () => <i data-testid="late-art" /> })}
      />,
    );
    expect(await screen.findByTestId('late-art')).toBeInTheDocument();
  });

  describe('failed', () => {
    it('draws the unplugged art by default', () => {
      const { container } = render(
        <StateView state="failed" size="inline" title="Something went wrong" />,
      );
      expect(
        container.querySelector('[data-art="unplugged"], [data-name="unplugged"]'),
      ).not.toBeNull();
    });

    it('offers Try again and shows the busy state while the retry runs', async () => {
      let done: () => void = () => {};
      const onRetry = vi.fn(() => new Promise<void>((r) => (done = r)));
      render(<StateView state="failed" title="Something went wrong" onRetry={onRetry} />);
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(onRetry).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.getByRole('button', { name: /Try again/ })).toBeDisabled());
      done();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
    });

    it('shows the request id as one copyable Ref line', async () => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      render(<StateView state="failed" title="Something went wrong" reference="req_42" />);
      await userEvent.click(screen.getByRole('button', { name: 'Ref req_42' }));
      expect(writeText).toHaveBeenCalledWith('req_42');
      vi.unstubAllGlobals();
    });
  });
});
