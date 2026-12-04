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

  it('shows no check when it wraps a reveal', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { container } = render(
      <DoneView title="Key" check={false}>
        <p>Secret</p>
      </DoneView>,
    );
    expect(container.querySelector('[data-done-check]')).toBeNull();
    expect(container.querySelectorAll('.wl-buddy')).toHaveLength(1);
  });

  it('keeps items with the same title', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<DoneView title="Sent" next={[{ title: 'Wait' }, { title: 'Wait' }]} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('puts the ring slot beside Done and can hide the title for a dialog that has one', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<DoneView title="Left" ring={<span data-testid="ring" />} showTitle={false} />);
    expect(screen.getByTestId('ring')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('lists what happens next, numbered, with a secondary beside Done', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const onSelect = vi.fn();
    const onDone = vi.fn();
    const { container } = render(
      <DoneView
        title="Sent"
        next={[{ title: 'The email arrives', line: 'It has the link.' }, { title: 'They sign in' }]}
        secondary={{ label: 'Invite another', onSelect }}
        doneLabel="Close"
        onDone={onDone}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('1The email arrivesIt has the link.');
    expect(container.querySelector('[data-done-check]')).not.toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Invite another' }));
    expect(onSelect).toHaveBeenCalledOnce();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('draws no check on a sorry buddy', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { container } = render(<DoneView title="Failed" mood="sad" scene="sorry" />);
    expect(container.querySelector('[data-done-check]')).toBeNull();
  });
});
