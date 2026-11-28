import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { DoneView } from './done-view.tsx';

afterEach(() => vi.unstubAllGlobals());

describe('DoneView', () => {
  it('shows the title, a consequence line and Done under a happy buddy', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const onDone = vi.fn();
    const { container } = render(
      <DoneView title="Key created" line="It is shown once." onDone={onDone} />,
    );
    expect(screen.getByRole('heading', { name: 'Key created' })).toBeInTheDocument();
    expect(screen.getByText('It is shown once.')).toBeInTheDocument();
    expect(container.querySelectorAll('.wl-buddy')).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('bursts six sparks after the lazy chunk loads, and none under reduced motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const first = render(<DoneView title="Saved" />);
    await vi.waitFor(() => expect(first.container.querySelectorAll('.wl-spark')).toHaveLength(6));
    first.unmount();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const reduced = render(<DoneView title="Saved" />);

    await vi.dynamicImportSettled();
    expect(reduced.container.querySelectorAll('.wl-spark')).toHaveLength(0);
  });

  it('shows children under the line and a sorry buddy without sparks', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { container } = render(
      <DoneView title="Failed" mood="sad" scene="sorry" sparks={false}>
        <p>Report</p>
      </DoneView>,
    );
    expect(screen.getByText('Report')).toBeInTheDocument();
    await vi.dynamicImportSettled();
    expect(container.querySelectorAll('.wl-spark')).toHaveLength(0);
  });

  it('puts the ring slot beside Done and can hide the title for a dialog that has one', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<DoneView title="Left" ring={<span data-testid="ring" />} showTitle={false} />);
    expect(screen.getByTestId('ring')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
